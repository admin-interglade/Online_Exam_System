import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { ROLES } from '../../common/constants/roles.js';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { generateOpaqueToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import { readAuditHistory } from '../../observability/audit/audit-history.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { AccountInvitationsRepository } from './account-invitations.repository.js';
import { type AdminAccountRow, AdminAccountsRepository } from './admin-accounts.repository.js';
import {
  adminActions,
  type AdminRole,
  adminStatus,
  removesSignInOrganizationAdmin,
} from './admin-accounts.rules.js';
import type {
  AdminUserDto,
  AdminUserPageDto,
  InviteAdminUserBody,
  ListAdminUsersQuery,
  UpdateAdminUserBody,
} from './admin-accounts.schemas.js';
import { PasswordResetRepository } from './password-reset.repository.js';
import { PasswordResetService } from './password-reset.service.js';
import { generateResetToken, hashResetToken } from './password-reset-secrets.js';
import { normalizeMobile } from './registration.rules.js';
import { SchoolAdminAccountsService } from './school-admin-accounts.service.js';
import type { AuditHistoryDto } from './school-admins.schemas.js';
import { DbSessionStore } from './session-store.js';

export interface AdminAccountsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'security' | 'audit'>;
  readonly logger: Logger;
  readonly now?: () => Date;
}

const ROLE_LABELS: Readonly<Record<AdminRole, string>> = {
  PORTAL_ADMIN: 'Portal Admin',
  ORGANIZATION_ADMIN: 'Organization Admin',
};

const HISTORY_DETAIL_KEYS = [
  'changed',
  'reason',
  'sessionsRevoked',
  'role',
  'fromRole',
  'toRole',
  'channel',
  'result',
  'self',
  'attempted',
] as const;
const HISTORY_LIMIT = 100;

const UNIQUE_FIELDS: Readonly<Record<string, ErrorDetail>> = {
  uq_users_email: { field: 'body.email', issue: 'An account already uses this email address.' },
  uq_users_mobile: { field: 'body.mobile', issue: 'An account already uses this mobile number.' },
};

const LAST_ADMIN_MESSAGE =
  'This is the only Organization Admin who can sign in. Invite another Organization Admin and wait until they have accepted the invitation before deactivating this account or changing its role.';

const plural = (count: number, unit: string) => `${String(count)} ${unit}${count === 1 ? '' : 's'}`;

/**
 * Portal Admin and Organization Admin account management for Organization Admins (ADR 0017):
 * list, invite, edit, change role, deactivate, reactivate, start a password reset, re-send the
 * invitation, and read the history. Built on the School Admin building blocks (ADR 0008, 0009):
 * the same invitations, password reset workflow, session revocation and audit history.
 *
 * The organization must always keep at least one Organization Admin who can sign in. Every
 * change that could remove one (deactivation, a role change) takes an organization-wide
 * advisory lock first, so concurrent requests are decided one after the other.
 */
export class AdminAccountsService {
  private readonly invitations: SchoolAdminAccountsService;
  private readonly resets: PasswordResetService;

  constructor(private readonly deps: AdminAccountsDeps) {
    this.invitations = new SchoolAdminAccountsService(deps);
    this.resets = new PasswordResetService(deps);
  }

  async list(principal: Principal, query: ListAdminUsersQuery): Promise<AdminUserPageDto> {
    const organizationId = this.organizationOf(principal);
    const repository = new AdminAccountsRepository(this.deps.db);
    const filters = {
      q: query.q === '' ? undefined : query.q,
      role: query.role,
      status: query.status,
    };
    const [rows, total, signIn] = await Promise.all([
      repository.search(organizationId, filters, query.sort, toLimitOffset(query)),
      repository.count(organizationId, filters),
      repository.signInOrganizationAdminIds(organizationId),
    ]);
    return {
      items: rows.map((row) => this.toDto(row, signIn, principal.userId)),
      page: buildPageMeta(query, total),
    };
  }

  async get(principal: Principal, id: string): Promise<AdminUserDto> {
    return this.load(this.organizationOf(principal), id, principal.userId);
  }

  /**
   * Creates the account (active, with a random unknown password) and emails an invitation to set
   * a password. Retrying the very same invitation returns it (`replayed`) without sending again;
   * any other use of the email or mobile number is a conflict.
   */
  async invite(
    principal: Principal,
    body: InviteAdminUserBody,
  ): Promise<{ account: AdminUserDto; replayed: boolean }> {
    const organizationId = this.organizationOf(principal);
    const mobile = normalizeMobile(body.mobile);
    const existing = await new AccountInvitationsRepository(this.deps.db).findAccountByIdentifiers({
      email: body.email,
      mobile,
      username: null,
    });
    if (existing) {
      const pendingHere =
        existing.organization_id === organizationId && existing.roles.includes(body.role);
      if (pendingHere && existing.email === body.email && existing.mobile === mobile) {
        const current = await this.load(organizationId, existing.id, principal.userId);
        if (current.status === 'INVITATION_PENDING' && current.name === body.name) {
          return { account: current, replayed: true };
        }
      }
      const details: ErrorDetail[] = [];
      const adminHere =
        existing.organization_id === organizationId &&
        existing.roles.some(
          (role) => role === ROLES.PORTAL_ADMIN || role === ROLES.ORGANIZATION_ADMIN,
        );
      if (existing.email === body.email) {
        details.push({
          field: 'body.email',
          issue: adminHere
            ? 'An administrator account already uses this email address. Open it to send the invitation again.'
            : 'An account already uses this email address.',
        });
      }
      if (existing.mobile === mobile) {
        details.push({
          field: 'body.mobile',
          issue: 'An account already uses this mobile number.',
        });
      }
      await this.rejected(principal, organizationId, null, 'invite', 'DUPLICATE_ACCOUNT', {
        role: body.role,
      });
      throw new AppError('ACCOUNT_ALREADY_EXISTS', {
        details,
        ...(adminHere ? { message: 'This administrator already has an account.' } : {}),
      });
    }

    const { token, hash } = generateResetToken();
    const expiresAt = this.invitationExpiry();
    let userId: string;
    try {
      userId = await withTransaction(this.deps.db, async (trx) => {
        const id = await new AdminAccountsRepository(trx).insertAdmin({
          organizationId,
          role: body.role,
          name: body.name,
          email: body.email,
          mobile,
          // Random and never shown: nobody can sign in before the invitation is accepted.
          passwordHash: await this.deps.passwordHasher.hash(generateOpaqueToken(32)),
        });
        await new AccountInvitationsRepository(trx).insertInvitation({
          userId: id,
          organizationId,
          schoolId: null,
          tokenHash: hash,
          expiresAt,
          invitedBy: principal.userId,
        });
        return id;
      });
    } catch (error) {
      const unique = UNIQUE_FIELDS[uniqueViolationConstraint(error) ?? ''];
      if (unique) throw new AppError('ACCOUNT_ALREADY_EXISTS', { details: [unique] });
      throw error;
    }

    await this.deps.audit.record({
      action: 'admin-users.account.invited',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'user', id: userId },
      tenant: { organizationId, schoolId: null },
      metadata: { role: body.role },
    });
    await this.deliver(organizationId, {
      userId,
      email: body.email,
      name: body.name,
      role: body.role,
      token,
      expiresAt,
    });
    return { account: await this.load(organizationId, userId, principal.userId), replayed: false };
  }

  /**
   * Changes the name, the role, and, while the invitation is not accepted yet, the email and
   * mobile number (a correction before first sign-in; afterwards the owner changes them). A new
   * email voids the emailed invitation link. A role change away from Organization Admin follows
   * the last-Organization-Admin rule and takes effect on the account's next request.
   */
  async update(principal: Principal, id: string, body: UpdateAdminUserBody): Promise<AdminUserDto> {
    const organizationId = this.organizationOf(principal);
    const mobile = body.mobile === undefined ? undefined : normalizeMobile(body.mobile);

    type Outcome =
      | { kind: 'done'; changed: string[]; fromRole: AdminRole; toRole: AdminRole | null }
      | { kind: 'last-admin'; role: AdminRole };
    let outcome: Outcome;
    try {
      outcome = await withTransaction(this.deps.db, async (trx): Promise<Outcome> => {
        const repository = new AdminAccountsRepository(trx);
        if (body.role !== undefined) await repository.lockOrganizationAdmins(organizationId);
        const current = await repository.find(organizationId, id, { lock: true });
        if (!current) throw AppError.notFound('administrator');
        const role = current.role_code as AdminRole;
        const status = adminStatus(current.status, current.invitation_status);

        const values: Parameters<AdminAccountsRepository['update']>[1] = {};
        if (body.name !== undefined && body.name !== current.display_name)
          values.display_name = body.name;
        if (body.email !== undefined && body.email !== current.email) values.email = body.email;
        if (mobile !== undefined && mobile !== current.mobile) values.mobile = mobile;
        if (
          (values.email !== undefined || values.mobile !== undefined) &&
          !this.contactEditable(current)
        ) {
          throw AppError.conflict(
            'The email address and mobile number can be changed only until the invitation is accepted. The administrator can change them in their own profile.',
          );
        }
        const toRole = body.role !== undefined && body.role !== role ? body.role : null;
        if (toRole !== null && removesSignInOrganizationAdmin({ role, status })) {
          const others = (await repository.signInOrganizationAdminIds(organizationId)).filter(
            (adminId) => adminId !== id,
          );
          if (others.length === 0) return { kind: 'last-admin', role };
        }

        const clashes: ErrorDetail[] = [];
        for (const column of ['email', 'mobile'] as const) {
          const value = values[column];
          if (value !== undefined && (await repository.identifierTaken(column, value, id))) {
            const detail = UNIQUE_FIELDS[`uq_users_${column}`];
            if (detail) clashes.push(detail);
          }
        }
        if (clashes.length > 0) throw new AppError('ACCOUNT_ALREADY_EXISTS', { details: clashes });

        const changed = Object.keys(values);
        if (changed.length > 0) await repository.update(id, values);
        if (toRole !== null) await repository.setRole(id, role, toRole);
        if (values.email !== undefined) {
          await new AccountInvitationsRepository(trx).voidPendingToken(id);
          await new PasswordResetRepository(trx).invalidateOpen(id, 'SUPERSEDED', this.now());
        }
        return { kind: 'done', changed, fromRole: role, toRole };
      });
    } catch (error) {
      const unique = UNIQUE_FIELDS[uniqueViolationConstraint(error) ?? ''];
      const failure = unique
        ? new AppError('ACCOUNT_ALREADY_EXISTS', { details: [unique] })
        : error;
      await this.auditRefusal(principal, organizationId, id, 'update', failure);
      throw failure;
    }

    if (outcome.kind === 'last-admin') {
      await this.rejected(principal, organizationId, id, 'change-role', 'LAST_ORGANIZATION_ADMIN', {
        fromRole: outcome.role,
        toRole: body.role ?? null,
      });
      throw new AppError('LAST_ORGANIZATION_ADMIN', { message: LAST_ADMIN_MESSAGE });
    }
    const tenant = { organizationId, schoolId: null };
    if (outcome.changed.length > 0) {
      await this.deps.audit.record({
        action: 'admin-users.account.updated',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'user', id },
        tenant,
        metadata: {
          changed: outcome.changed.map((column) => COLUMN_FIELDS[column] ?? column),
          ...(body.reason ? { reason: body.reason } : {}),
        },
      });
    }
    if (outcome.toRole !== null) {
      await this.deps.audit.record({
        action: 'admin-users.role.changed',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'user', id },
        tenant,
        metadata: {
          fromRole: outcome.fromRole,
          toRole: outcome.toRole,
          self: id === principal.userId,
          ...(body.reason ? { reason: body.reason } : {}),
        },
      });
    }
    return this.load(organizationId, id, principal.userId);
  }

  /**
   * Deactivates the account and ends its sessions at once. Refused with LAST_ORGANIZATION_ADMIN
   * when it is the organization's only Organization Admin who can sign in (also for oneself).
   */
  async deactivate(principal: Principal, id: string, reason: string | undefined) {
    const organizationId = this.organizationOf(principal);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new AdminAccountsRepository(trx);
      await repository.lockOrganizationAdmins(organizationId);
      const current = await repository.find(organizationId, id, { lock: true });
      if (!current) throw AppError.notFound('administrator');
      const role = current.role_code as AdminRole;
      const status = adminStatus(current.status, current.invitation_status);
      if (status === 'INACTIVE') return { kind: 'unchanged' as const, revoked: 0 };
      if (removesSignInOrganizationAdmin({ role, status })) {
        const others = (await repository.signInOrganizationAdminIds(organizationId)).filter(
          (adminId) => adminId !== id,
        );
        if (others.length === 0) return { kind: 'last-admin' as const, role };
      }
      await repository.update(id, { status: 'DISABLED' });
      const revoked = await new DbSessionStore(trx).revokeAllForUser(id, 'ADMIN');
      return { kind: 'changed' as const, revoked, role };
    });

    if (outcome.kind === 'last-admin') {
      await this.rejected(principal, organizationId, id, 'deactivate', 'LAST_ORGANIZATION_ADMIN', {
        role: outcome.role,
        self: id === principal.userId,
      });
      throw new AppError('LAST_ORGANIZATION_ADMIN', { message: LAST_ADMIN_MESSAGE });
    }
    if (outcome.kind === 'changed') {
      await this.deps.audit.record({
        action: 'admin-users.account.deactivated',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'user', id },
        tenant: { organizationId, schoolId: null },
        metadata: {
          role: outcome.role,
          sessionsRevoked: outcome.revoked,
          self: id === principal.userId,
          ...(reason ? { reason } : {}),
        },
      });
    }
    return {
      account: await this.load(organizationId, id, principal.userId),
      changed: outcome.kind === 'changed',
      sessionsRevoked: outcome.revoked,
    };
  }

  /** Restores the account. Whether it can sign in yet depends on its invitation (`status`). */
  async reactivate(principal: Principal, id: string, reason: string | undefined) {
    const organizationId = this.organizationOf(principal);
    const changed = await withTransaction(this.deps.db, async (trx) => {
      const repository = new AdminAccountsRepository(trx);
      const current = await repository.find(organizationId, id, { lock: true });
      if (!current) throw AppError.notFound('administrator');
      if (current.status === 'ACTIVE') return false;
      await repository.update(id, { status: 'ACTIVE' });
      return true;
    });
    if (changed) {
      await this.deps.audit.record({
        action: 'admin-users.account.reactivated',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'user', id },
        tenant: { organizationId, schoolId: null },
        metadata: reason ? { reason } : {},
      });
    }
    return {
      account: await this.load(organizationId, id, principal.userId),
      changed,
      sessionsRevoked: 0,
    };
  }

  /**
   * Starts the normal password reset for the account: the same single-use, time-limited email
   * link as "forgot password", with its limits. Nothing secret comes back.
   */
  async triggerPasswordReset(
    principal: Principal,
    id: string,
  ): Promise<{ status: 'SENT' | 'FAILED'; method: 'email'; expiresAt: string | null }> {
    const organizationId = this.organizationOf(principal);
    const account = await this.load(organizationId, id, principal.userId);
    if (!account.allowedActions.includes('RESET_PASSWORD')) {
      await this.rejected(principal, organizationId, id, 'reset-password', 'NOT_ALLOWED', {
        status: account.status,
      });
      throw AppError.conflict(this.resetRefusal(account));
    }
    const outcome = await this.resets.requestResetForAccount(id, principal.userId);
    await this.deps.audit.record({
      action: 'admin-users.password-reset.requested',
      outcome: outcome.status === 'SENT' ? 'success' : 'failure',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'user', id },
      tenant: { organizationId, schoolId: null },
      metadata: {
        channel: 'email',
        result: outcome.status === 'SKIPPED' ? outcome.reason : outcome.status,
      },
    });
    if (outcome.status === 'SKIPPED') {
      if (outcome.reason === 'INELIGIBLE') throw AppError.conflict(this.resetRefusal(account));
      throw new AppError('RATE_LIMITED', {
        message:
          'A password reset email was sent to this account recently. Wait a few minutes before sending another.',
      });
    }
    return {
      status: outcome.status,
      method: 'email',
      expiresAt: outcome.status === 'SENT' ? outcome.expiresAt.toISOString() : null,
    };
  }

  /** Sends the invitation again with a new link (the old one stops working). */
  async resendInvitation(principal: Principal, id: string): Promise<AdminUserDto> {
    const organizationId = this.organizationOf(principal);
    const account = await this.load(organizationId, id, principal.userId);
    const now = this.now();
    const { token, hash } = generateResetToken();
    const expiresAt = this.invitationExpiry();
    const invitation = await this.rotateInvitation(organizationId, id, {
      now,
      tokenHash: hash,
      expiresAt,
    }).catch(async (error: unknown) => {
      await this.auditRefusal(principal, organizationId, id, 'resend-invitation', error);
      throw error;
    });
    await this.deps.audit.record({
      action: 'admin-users.invitation.resend-requested',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'user', id },
      tenant: { organizationId, schoolId: null },
    });
    await this.deliver(organizationId, {
      userId: id,
      email: invitation.email,
      name: invitation.display_name ?? invitation.email,
      role: account.role,
      token,
      expiresAt,
    });
    return this.load(organizationId, id, principal.userId);
  }

  async history(principal: Principal, id: string): Promise<AuditHistoryDto> {
    const organizationId = this.organizationOf(principal);
    await this.load(organizationId, id, principal.userId);
    if (this.deps.config.audit.sink !== 'database') return { available: false, entries: [] };
    const entries = await readAuditHistory(this.deps.db, {
      organizationId,
      resourceType: 'user',
      resourceId: id,
      detailKeys: HISTORY_DETAIL_KEYS,
      limit: HISTORY_LIMIT,
    });
    return { available: true, entries };
  }

  // --- helpers --------------------------------------------------------------------------------

  /** Organization-level only: a school-scoped principal never manages central admins. */
  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId != null) throw AppError.forbidden(undefined, 'school-scoped-principal');
    return tenant.organizationId;
  }

  private async load(organizationId: string, id: string, selfId: string): Promise<AdminUserDto> {
    const repository = new AdminAccountsRepository(this.deps.db);
    const [row, signIn] = await Promise.all([
      repository.find(organizationId, id),
      repository.signInOrganizationAdminIds(organizationId),
    ]);
    if (!row) throw AppError.notFound('administrator');
    return this.toDto(row, signIn, selfId);
  }

  private contactEditable(row: AdminAccountRow): boolean {
    return row.invitation_status !== null && row.invitation_status !== 'ACCEPTED';
  }

  private toDto(
    row: AdminAccountRow,
    signInOrgAdmins: readonly string[],
    selfId: string,
  ): AdminUserDto {
    const role = row.role_code as AdminRole;
    const status = adminStatus(row.status, row.invitation_status);
    const invitation = this.invitations.invitationDto(row, row.status === 'ACTIVE');
    const lastActiveOrganizationAdmin =
      role === ROLES.ORGANIZATION_ADMIN &&
      signInOrgAdmins.length === 1 &&
      signInOrgAdmins[0] === row.id;
    return {
      id: row.id,
      name: row.display_name,
      email: row.email,
      mobile: row.mobile,
      role,
      status,
      invitation,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      lastLoginAt: row.last_login_at?.toISOString() ?? null,
      isSelf: row.id === selfId,
      lastActiveOrganizationAdmin,
      contactEditable: this.contactEditable(row),
      allowedActions: adminActions({
        status,
        role,
        lastSignInOrganizationAdmin: lastActiveOrganizationAdmin,
        canResendInvitation: invitation?.canResend ?? false,
        emailResetEnabled: this.deps.config.auth.passwordReset.methods.includes('email'),
      }),
    };
  }

  private resetRefusal(account: AdminUserDto): string {
    switch (account.status) {
      case 'INACTIVE':
        return 'This account is deactivated. Reactivate it before resetting the password.';
      case 'INVITATION_PENDING':
        return 'This administrator has not set a password yet. Send the invitation again instead.';
      default:
        return 'Password reset by email is not available for this account.';
    }
  }

  /** Locks the account's invitation, checks it can be sent again, and gives it a new link. */
  private async rotateInvitation(
    organizationId: string,
    id: string,
    link: { now: Date; tokenHash: string; expiresAt: Date },
  ) {
    return withTransaction(this.deps.db, async (trx) => {
      const repository = new AccountInvitationsRepository(trx);
      const current = await repository.lockInvitationForUser(organizationId, id);
      if (!current) throw AppError.conflict('This account has no invitation to send.');
      if (current.status === 'ACCEPTED') {
        throw AppError.conflict('This invitation has already been accepted.');
      }
      if (current.account_status !== 'ACTIVE') {
        throw AppError.conflict('This account is deactivated. Reactivate it before inviting.');
      }
      const availableAt = this.invitations.resendAvailableAt(current.status, current.last_sent_at);
      if (availableAt && availableAt > link.now) {
        const seconds = Math.ceil((availableAt.getTime() - link.now.getTime()) / 1000);
        throw new AppError('INVITATION_RESEND_COOLDOWN', {
          headers: { 'Retry-After': String(seconds) },
        });
      }
      await repository.rotateToken(current.id, {
        tokenHash: link.tokenHash,
        expiresAt: link.expiresAt,
      });
      return current;
    });
  }

  /** Records an expected refusal (conflict, duplicate, cooldown); unexpected errors are not audited here. */
  private async auditRefusal(
    principal: Principal,
    organizationId: string,
    targetId: string,
    attempted: string,
    error: unknown,
  ): Promise<void> {
    if (!(error instanceof AppError) || error.statusCode >= 500 || error.code === 'NOT_FOUND')
      return;
    await this.rejected(principal, organizationId, targetId, attempted, error.code, {});
  }

  /** A refused management request, recorded for the audit trail. */
  private async rejected(
    principal: Principal,
    organizationId: string,
    targetId: string | null,
    attempted: string,
    reason: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit.record({
      action: 'admin-users.request.rejected',
      outcome: 'failure',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'user', id: targetId },
      tenant: { organizationId, schoolId: null },
      metadata: { attempted, reason, ...extra },
    });
  }

  private async deliver(
    organizationId: string,
    invitation: {
      userId: string;
      email: string;
      name: string;
      role: AdminRole;
      token: string;
      expiresAt: Date;
    },
  ): Promise<void> {
    const settings = this.deps.config.auth.invitations;
    const link = `${settings.acceptUrl}?token=${encodeURIComponent(invitation.token)}`;
    const roleLabel = ROLE_LABELS[invitation.role];
    let delivery: 'SENT' | 'FAILED' = 'SENT';
    try {
      await this.deps.integrations.email.send({
        to: [invitation.email],
        subject: `You are invited as ${roleLabel} of the Online Examination System`,
        text: [
          `Hello ${invitation.name},`,
          `You have been added as ${roleLabel} on the Online Examination System.`,
          `Open this link to set your password. It works once and expires in ${plural(settings.ttlHours, 'hour')}:`,
          link,
          'If you were not expecting this invitation, you can ignore this email.',
        ].join('\n\n'),
        template: 'admin-invitation',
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
      action: delivery === 'SENT' ? 'admin-users.invitation.sent' : 'admin-users.invitation.failed',
      outcome: delivery === 'SENT' ? 'success' : 'failure',
      resource: { type: 'user', id: invitation.userId },
      tenant: { organizationId, schoolId: null },
      metadata: {
        channel: 'email',
        role: invitation.role,
        expiresAt: invitation.expiresAt.toISOString(),
      },
    });
  }

  private invitationExpiry(): Date {
    return new Date(this.now().getTime() + this.deps.config.auth.invitations.ttlHours * 3_600_000);
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}

const COLUMN_FIELDS: Readonly<Record<string, string>> = {
  display_name: 'name',
  email: 'email',
  mobile: 'mobile',
};
