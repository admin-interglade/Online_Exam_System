import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { PasswordHasher } from '../../common/security/password.js';
import { generateOpaqueToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { AccountInvitationsRepository } from './account-invitations.repository.js';
import type { InvitationStoredStatus } from './auth.tables.js';
import { checkPassword, PASSWORD_ISSUE_MESSAGES } from './password-policy.js';
import {
  generateResetToken,
  hashResetToken,
  RESET_TOKEN_PATTERN,
} from './password-reset-secrets.js';
import { normalizeMobile } from './registration.rules.js';
import type {
  AcceptInvitationBody,
  CreateSchoolAdminBody,
  InvitationDto,
  SchoolAdminDto,
} from './school-admins.schemas.js';
import { DbSessionStore } from './session-store.js';

export interface SchoolAdminAccountsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth'>;
  readonly logger: Logger;
  /** Injectable for tests. */
  readonly now?: () => Date;
}

/** The school a School Admin is provisioned for, already authorized by the caller. */
export interface SchoolRef {
  readonly organizationId: string;
  readonly id: string;
  readonly name: string;
}

export type InvitationDelivery = 'SENT' | 'FAILED';

type AdminRow = Awaited<ReturnType<AccountInvitationsRepository['listSchoolAdmins']>>[number];

/** The invitation columns a School Admin query selects. */
export type InvitationColumns = Pick<
  AdminRow,
  | 'invitation_status'
  | 'invitation_expires_at'
  | 'invitation_send_count'
  | 'invitation_last_sent_at'
  | 'invitation_last_failure_at'
  | 'invitation_accepted_at'
>;

/** Account statuses whose invitation can still be accepted (not disabled or suspended). */
const ACCEPTING_STATUSES: ReadonlySet<string> = new Set(['ACTIVE', 'PENDING_PAYMENT']);

const plural = (count: number, unit: string) => `${String(count)} ${unit}${count === 1 ? '' : 's'}`;

/**
 * First-admin onboarding for schools (ADR 0008): provisions School Admin accounts, invites them
 * by email to set their own password, re-sends failed or expired invitations, and ends their
 * sessions when the school is deactivated.
 *
 * - The account is created ACTIVE with a random, unknown password. Nobody can sign in with it
 *   until the invitation is accepted (or the owner uses "forgot password" on their own email).
 * - Delivery runs after the account is committed. A failed send never rolls the account back;
 *   it is recorded as FAILED and can be retried.
 * - Only a hash of the invitation token is stored. Re-sending rotates it, so an older link stops
 *   working, and a cooldown stops accidental double sends.
 */
export class SchoolAdminAccountsService {
  constructor(private readonly deps: SchoolAdminAccountsDeps) {}

  async list(school: SchoolRef): Promise<SchoolAdminDto[]> {
    const rows = await new AccountInvitationsRepository(this.deps.db).listSchoolAdmins(
      school.organizationId,
      school.id,
    );
    return rows.map((row) => this.toDto(row, school.id));
  }

  /**
   * Creates the School Admin for `school` and sends the invitation. A retry with the same email,
   * mobile number and school returns the existing admin (`replayed`) instead of a duplicate.
   */
  async create(
    actorId: string,
    school: SchoolRef,
    body: CreateSchoolAdminBody,
  ): Promise<{ admin: SchoolAdminDto; replayed: boolean }> {
    const mobile = normalizeMobile(body.mobile);
    const repository = new AccountInvitationsRepository(this.deps.db);
    const existing = await repository.findAccountByIdentifiers({
      email: body.email,
      mobile,
      username: body.username,
    });
    if (existing) {
      const sameAdmin =
        existing.school_id === school.id &&
        existing.organization_id === school.organizationId &&
        existing.roles.includes('SCHOOL_ADMIN') &&
        existing.email === body.email &&
        existing.mobile === mobile;
      if (sameAdmin) return { admin: await this.one(school, existing.id), replayed: true };
      throw this.accountExists(existing, { email: body.email, mobile, username: body.username });
    }

    const { token, hash } = generateResetToken();
    const expiresAt = this.expiry();
    let userId: string;
    try {
      userId = await withTransaction(this.deps.db, async (trx) => {
        const accounts = new AccountInvitationsRepository(trx);
        const id = await accounts.insertSchoolAdmin({
          organizationId: school.organizationId,
          schoolId: school.id,
          name: body.name,
          email: body.email,
          mobile,
          username: body.username,
          // Random and never shown: the account cannot be used before the invitation is accepted.
          passwordHash: await this.deps.passwordHasher.hash(generateOpaqueToken(32)),
        });
        await accounts.insertInvitation({
          userId: id,
          organizationId: school.organizationId,
          schoolId: school.id,
          tokenHash: hash,
          expiresAt,
          invitedBy: actorId,
        });
        return id;
      });
    } catch (error) {
      if (/^uq_users_/.test(uniqueViolationConstraint(error) ?? '')) {
        throw new AppError('ACCOUNT_ALREADY_EXISTS');
      }
      throw error;
    }

    await this.deps.audit.record({
      action: 'school-admins.account.created',
      outcome: 'success',
      resource: { type: 'user', id: userId },
      tenant: { organizationId: school.organizationId, schoolId: school.id },
      metadata: { role: 'SCHOOL_ADMIN', schoolId: school.id },
    });
    await this.deliver(school, { userId, email: body.email, name: body.name, token, expiresAt });
    return { admin: await this.one(school, userId), replayed: false };
  }

  /**
   * Sends the invitation again with a new link (the old one stops working). Refused for accepted
   * invitations and during the cooldown after a successful send; a failed send can be retried
   * at once.
   */
  async resend(actorId: string, school: SchoolRef, userId: string): Promise<SchoolAdminDto> {
    const now = this.now();
    const { token, hash } = generateResetToken();
    const expiresAt = this.expiry();
    const invitation = await withTransaction(this.deps.db, async (trx) => {
      const repository = new AccountInvitationsRepository(trx);
      const current = await repository.lockInvitationForSchoolAdmin(
        school.organizationId,
        school.id,
        userId,
      );
      if (!current) throw AppError.notFound('invitation');
      if (current.status === 'ACCEPTED') {
        throw AppError.conflict('This invitation has already been accepted.');
      }
      if (current.account_status !== 'ACTIVE') {
        throw AppError.conflict('This account is not active, so it cannot be invited.');
      }
      const availableAt = this.resendAvailableAt(current.status, current.last_sent_at);
      if (availableAt && availableAt > now) {
        const seconds = Math.ceil((availableAt.getTime() - now.getTime()) / 1000);
        throw new AppError('INVITATION_RESEND_COOLDOWN', {
          headers: { 'Retry-After': String(seconds) },
        });
      }
      await repository.rotateToken(current.id, { tokenHash: hash, expiresAt });
      return current;
    });

    await this.deps.audit.record({
      action: 'school-admins.invitation.resend-requested',
      outcome: 'success',
      actor: { type: 'user', id: actorId },
      resource: { type: 'user', id: userId },
      tenant: { organizationId: school.organizationId, schoolId: school.id },
    });
    await this.deliver(school, {
      userId,
      email: invitation.email,
      name: invitation.display_name ?? invitation.email,
      token,
      expiresAt,
    });
    return this.one(school, userId);
  }

  /**
   * PUBLIC: sets the password with an invitation token (admin invitations and student activation
   * links alike). One generic error for every failure.
   */
  async accept(body: AcceptInvitationBody): Promise<void> {
    const now = this.now();
    if (!RESET_TOKEN_PATTERN.test(body.token)) {
      await this.auditAcceptFailure(null, 'MALFORMED');
      throw new AppError('INVITATION_INVALID');
    }
    type Outcome =
      | { kind: 'accepted'; userId: string; organizationId: string; schoolId: string | null }
      | { kind: 'invalid'; reason: string; userId: string | null }
      | { kind: 'policy'; details: ErrorDetail[] };

    const outcome = await withTransaction(this.deps.db, async (trx): Promise<Outcome> => {
      const repository = new AccountInvitationsRepository(trx);
      const invitation = await repository.lockByTokenHash(hashResetToken(body.token));
      if (!invitation) return { kind: 'invalid', reason: 'UNKNOWN', userId: null };
      if (invitation.status === 'ACCEPTED') {
        return { kind: 'invalid', reason: 'ALREADY_ACCEPTED', userId: invitation.user_id };
      }
      if (invitation.expires_at <= now) {
        return { kind: 'invalid', reason: 'EXPIRED', userId: invitation.user_id };
      }
      // Students registered by their school (ADR 0013) activate while their registration fee is
      // still unpaid, exactly like self-registered students sign in before paying it.
      if (!ACCEPTING_STATUSES.has(invitation.account_status)) {
        return { kind: 'invalid', reason: 'ACCOUNT_INACTIVE', userId: invitation.user_id };
      }
      const issues = checkPassword(body.newPassword, invitation);
      if (issues.length > 0) {
        return {
          kind: 'policy',
          details: issues.map((issue) => ({
            field: 'body.newPassword',
            issue: PASSWORD_ISSUE_MESSAGES[issue],
          })),
        };
      }
      await repository.accept(
        invitation.id,
        invitation.user_id,
        await this.deps.passwordHasher.hash(body.newPassword),
        now,
      );
      // Nothing should be signed in yet; end anything that is, to be safe.
      await new DbSessionStore(trx).revokeAllForUser(invitation.user_id, 'PASSWORD_RESET');
      return {
        kind: 'accepted',
        userId: invitation.user_id,
        organizationId: invitation.organization_id,
        schoolId: invitation.school_id,
      };
    });

    if (outcome.kind === 'policy') throw AppError.validation(outcome.details);
    if (outcome.kind === 'invalid') {
      await this.auditAcceptFailure(outcome.userId, outcome.reason);
      throw new AppError('INVITATION_INVALID');
    }
    await this.deps.audit.record({
      action: 'auth.invitation.accepted',
      outcome: 'success',
      actor: { type: 'user', id: outcome.userId },
      resource: { type: 'user', id: outcome.userId },
      tenant: { organizationId: outcome.organizationId, schoolId: outcome.schoolId },
    });
  }

  /**
   * Ends every session of the school's School Admins (on deactivation). Sign-in and session
   * checks refuse them while the school stays inactive, so this only makes it immediate.
   */
  async revokeSchoolSessions(school: SchoolRef): Promise<number> {
    return withTransaction(this.deps.db, async (trx) => {
      const ids = await new AccountInvitationsRepository(trx).schoolAdminIds(
        school.organizationId,
        school.id,
      );
      const store = new DbSessionStore(trx);
      let revoked = 0;
      for (const id of ids) revoked += await store.revokeAllForUser(id, 'ADMIN');
      return revoked;
    });
  }

  // --- helpers --------------------------------------------------------------------------------

  private async deliver(
    school: SchoolRef,
    invitation: { userId: string; email: string; name: string; token: string; expiresAt: Date },
  ): Promise<InvitationDelivery> {
    const settings = this.deps.config.auth.invitations;
    const link = `${settings.acceptUrl}?token=${encodeURIComponent(invitation.token)}`;
    let delivery: InvitationDelivery = 'SENT';
    try {
      await this.deps.integrations.email.send({
        to: [invitation.email],
        subject: `You are invited to manage ${school.name}`,
        text: [
          `Hello ${invitation.name},`,
          `You have been added as the School Admin of ${school.name} on the Online Examination System.`,
          `Open this link to set your password. It works once and expires in ${plural(settings.ttlHours, 'hour')}:`,
          link,
          'If you were not expecting this invitation, you can ignore this email.',
        ].join('\n\n'),
        template: 'school-admin-invitation',
        idempotencyKey: `invitation:${hashResetToken(invitation.token)}`,
      });
    } catch (error) {
      delivery = 'FAILED';
      // Never the link or the address.
      this.deps.logger.warn({ err: error, userId: invitation.userId }, 'invitation email failed');
    }
    await new AccountInvitationsRepository(this.deps.db).recordDelivery(
      invitation.userId,
      delivery,
      this.now(),
    );
    await this.deps.audit.record({
      action:
        delivery === 'SENT' ? 'school-admins.invitation.sent' : 'school-admins.invitation.failed',
      outcome: delivery === 'SENT' ? 'success' : 'failure',
      resource: { type: 'user', id: invitation.userId },
      tenant: { organizationId: school.organizationId, schoolId: school.id },
      metadata: { channel: 'email', expiresAt: invitation.expiresAt.toISOString() },
    });
    return delivery;
  }

  private async one(school: SchoolRef, userId: string): Promise<SchoolAdminDto> {
    const admin = (await this.list(school)).find((row) => row.id === userId);
    if (!admin) throw AppError.notFound('school admin');
    return admin;
  }

  private toDto(row: AdminRow, schoolId: string): SchoolAdminDto {
    return {
      id: row.id,
      role: 'SCHOOL_ADMIN',
      schoolId,
      name: row.display_name,
      email: row.email,
      mobile: row.mobile,
      username: row.username,
      accountStatus: row.status,
      createdAt: row.created_at.toISOString(),
      lastLoginAt: row.last_login_at?.toISOString() ?? null,
      invitation: this.invitationDto(row, row.status === 'ACTIVE'),
    };
  }

  /** The invitation as clients see it (EXPIRED derived, resend availability). */
  invitationDto(row: InvitationColumns, accountActive: boolean): InvitationDto | null {
    if (row.invitation_status === null || row.invitation_expires_at === null) return null;
    const now = this.now();
    const stored = row.invitation_status;
    const expired = stored !== 'ACCEPTED' && row.invitation_expires_at <= now;
    const availableAt = this.resendAvailableAt(stored, row.invitation_last_sent_at);
    const cooling = availableAt !== null && availableAt > now;
    return {
      status: expired ? 'EXPIRED' : stored,
      expiresAt: row.invitation_expires_at.toISOString(),
      sendCount: row.invitation_send_count ?? 0,
      lastSentAt: row.invitation_last_sent_at?.toISOString() ?? null,
      lastFailureAt: row.invitation_last_failure_at?.toISOString() ?? null,
      acceptedAt: row.invitation_accepted_at?.toISOString() ?? null,
      canResend: stored !== 'ACCEPTED' && accountActive && !cooling,
      resendAvailableAt: cooling ? availableAt.toISOString() : null,
    };
  }

  /** End of the cooldown after a successful send; null when there is none. */
  private resendAvailableAt(status: InvitationStoredStatus, lastSentAt: Date | null): Date | null {
    if (status !== 'SENT' || lastSentAt === null) return null;
    const cooldown = this.deps.config.auth.invitations.resendCooldownSeconds;
    return new Date(lastSentAt.getTime() + cooldown * 1000);
  }

  private accountExists(
    existing: { email: string; mobile: string; username: string | null },
    wanted: { email: string; mobile: string; username: string | null },
  ): AppError {
    const details: ErrorDetail[] = [];
    if (existing.email === wanted.email) {
      details.push({ field: 'body.email', issue: 'An account already uses this email address.' });
    }
    if (existing.mobile === wanted.mobile) {
      details.push({ field: 'body.mobile', issue: 'An account already uses this mobile number.' });
    }
    if (wanted.username !== null && existing.username === wanted.username) {
      details.push({ field: 'body.username', issue: 'This username is taken.' });
    }
    return new AppError('ACCOUNT_ALREADY_EXISTS', { details });
  }

  private async auditAcceptFailure(userId: string | null, reason: string): Promise<void> {
    await this.deps.audit.record({
      action: 'auth.invitation.accept-failed',
      outcome: 'failure',
      actor: userId ? { type: 'user', id: userId } : { type: 'anonymous' },
      resource: { type: 'user', id: userId },
      metadata: { reason },
    });
  }

  private expiry(): Date {
    return new Date(this.now().getTime() + this.deps.config.auth.invitations.ttlHours * 3_600_000);
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
