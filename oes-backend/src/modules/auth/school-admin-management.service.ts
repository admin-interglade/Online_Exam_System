import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { AppConfig } from '../../config/index.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import { readAuditHistory } from '../../observability/audit/audit-history.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { type SchoolRefDto, SchoolsService } from '../schools/index.js';

import { AccountInvitationsRepository } from './account-invitations.repository.js';
import { PasswordResetRepository } from './password-reset.repository.js';
import { PasswordResetService } from './password-reset.service.js';
import { normalizeMobile } from './registration.rules.js';
import {
  DEACTIVATED_STATUSES,
  type SchoolAdminAccountRow,
  SchoolAdminAccountsRepository,
} from './school-admin-accounts.repository.js';
import { SchoolAdminAccountsService } from './school-admin-accounts.service.js';
import type {
  AuditHistoryDto,
  CreateSchoolAdminAccountBody,
  ListSchoolAdminsQuery,
  SchoolAdminAccountDto,
  SchoolAdminAccountPageDto,
  SchoolAdminAction,
  UpdateSchoolAdminAccountBody,
} from './school-admins.schemas.js';
import { DbSessionStore } from './session-store.js';

export interface SchoolAdminManagementDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'security' | 'audit'>;
  readonly logger: Logger;
  readonly now?: () => Date;
}

/** Audit metadata keys an admin may see in an account's history. */
const HISTORY_DETAIL_KEYS = [
  'changed',
  'reason',
  'sessionsRevoked',
  'schoolId',
  'fromSchoolId',
  'toSchoolId',
  'role',
  'channel',
  'result',
] as const;
const HISTORY_LIMIT = 100;

const UNIQUE_FIELDS: Readonly<Record<string, { field: string; issue: string }>> = {
  uq_users_email: { field: 'body.email', issue: 'An account already uses this email address.' },
  uq_users_mobile: { field: 'body.mobile', issue: 'An account already uses this mobile number.' },
  uq_users_username: { field: 'body.username', issue: 'This username is taken.' },
};

/**
 * School Admin account management for Portal Admins (ADR 0009): list and search across the
 * organization, create (with invitation), edit, deactivate, reactivate, start a password reset,
 * and read an account's history. A school may have any number of School Admins.
 *
 * Statuses: ACTIVE, and DEACTIVATED (stored as `users.status = DISABLED`). Deactivation ends the
 * account's sessions and sign-in refuses it; reactivation restores access when the rest allows it
 * (accepted invitation, active school), which `access` reports.
 */
export class SchoolAdminManagementService {
  private readonly accounts: SchoolAdminAccountsService;
  private readonly resets: PasswordResetService;

  constructor(private readonly deps: SchoolAdminManagementDeps) {
    this.accounts = new SchoolAdminAccountsService(deps);
    this.resets = new PasswordResetService(deps);
  }

  async list(
    principal: Principal,
    query: ListSchoolAdminsQuery,
  ): Promise<SchoolAdminAccountPageDto> {
    const organizationId = this.organizationOf(principal);
    const repository = new SchoolAdminAccountsRepository(this.deps.db);
    const filters = {
      q: query.q === '' ? undefined : query.q,
      schoolId: query.schoolId,
      status: query.status,
    };
    const [rows, total] = await Promise.all([
      repository.search(organizationId, filters, query.sort, toLimitOffset(query)),
      repository.count(organizationId, filters),
    ]);
    const schools = await new SchoolsService(this.deps.db).refs(
      organizationId,
      rows.flatMap((row) => (row.school_id ? [row.school_id] : [])),
    );
    return {
      items: rows.map((row) => this.toDto(row, schools.get(row.school_id ?? '') ?? null)),
      page: buildPageMeta(query, total),
    };
  }

  async get(principal: Principal, id: string): Promise<SchoolAdminAccountDto> {
    return this.load(this.organizationOf(principal), id);
  }

  /** Creates a School Admin for any active school of the organization and sends the invitation. */
  async create(
    principal: Principal,
    body: CreateSchoolAdminAccountBody,
  ): Promise<{ account: SchoolAdminAccountDto; replayed: boolean }> {
    const organizationId = this.organizationOf(principal);
    const school = await this.activeSchool(organizationId, body.schoolId);
    const { admin, replayed } = await this.accounts.create(
      principal.userId,
      { organizationId, id: school.id, name: school.name },
      { name: body.name, email: body.email, mobile: body.mobile, username: body.username },
    );
    return { account: await this.load(organizationId, admin.id), replayed };
  }

  /**
   * Changes name, email, mobile, username or school. Role, status and password are never
   * editable here. A new email voids an unaccepted invitation link and any open password reset
   * link (they went to the old address); the admin re-sends the invitation afterwards.
   */
  async update(
    principal: Principal,
    id: string,
    body: UpdateSchoolAdminAccountBody,
  ): Promise<SchoolAdminAccountDto> {
    const organizationId = this.organizationOf(principal);
    const now = this.now();
    if (body.schoolId !== undefined) await this.activeSchool(organizationId, body.schoolId);
    const mobile = body.mobile === undefined ? undefined : normalizeMobile(body.mobile);

    let result: { changed: string[]; fromSchoolId: string | null; emailChanged: boolean };
    try {
      result = await withTransaction(this.deps.db, async (trx) => {
        const repository = new SchoolAdminAccountsRepository(trx);
        const current = await repository.find(organizationId, id, { lock: true });
        if (!current) throw AppError.notFound('School Admin');

        const values: Parameters<SchoolAdminAccountsRepository['update']>[1] = {};
        if (body.name !== undefined && body.name !== current.display_name)
          values.display_name = body.name;
        if (body.email !== undefined && body.email !== current.email) values.email = body.email;
        if (mobile !== undefined && mobile !== current.mobile) values.mobile = mobile;
        if (body.username !== undefined && body.username !== current.username) {
          values.username = body.username;
        }
        if (body.schoolId !== undefined && body.schoolId !== current.school_id) {
          values.school_id = body.schoolId;
        }

        const clashes: ErrorDetail[] = [];
        for (const [column, field] of [
          ['email', 'body.email'],
          ['mobile', 'body.mobile'],
          ['username', 'body.username'],
        ] as const) {
          const value = values[column];
          if (typeof value === 'string' && (await repository.identifierTaken(column, value, id))) {
            clashes.push({
              field,
              issue: UNIQUE_FIELDS[`uq_users_${column}`]?.issue ?? 'Already used.',
            });
          }
        }
        if (clashes.length > 0) throw new AppError('ACCOUNT_ALREADY_EXISTS', { details: clashes });

        const changed = Object.keys(values);
        if (changed.length > 0) await repository.update(id, values);
        if (values.school_id !== undefined) {
          await new AccountInvitationsRepository(trx).moveSchool(id, values.school_id);
        }
        const emailChanged = values.email !== undefined;
        if (emailChanged) {
          await new AccountInvitationsRepository(trx).voidPendingToken(id);
          await new PasswordResetRepository(trx).invalidateOpen(id, 'SUPERSEDED', now);
        }
        return { changed, fromSchoolId: current.school_id, emailChanged };
      });
    } catch (error) {
      const unique = UNIQUE_FIELDS[uniqueViolationConstraint(error) ?? ''];
      if (unique) {
        throw new AppError('ACCOUNT_ALREADY_EXISTS', {
          details: [{ field: unique.field, issue: unique.issue }],
        });
      }
      throw error;
    }

    if (result.changed.length > 0) {
      const movedSchool = result.changed.includes('school_id');
      await this.deps.audit.record({
        action: 'school-admins.account.updated',
        outcome: 'success',
        resource: { type: 'user', id },
        tenant: { organizationId, schoolId: body.schoolId ?? result.fromSchoolId },
        metadata: {
          changed: result.changed.map((column) => COLUMN_FIELDS[column] ?? column),
          ...(movedSchool ? { fromSchoolId: result.fromSchoolId, toSchoolId: body.schoolId } : {}),
        },
      });
    }
    return this.load(organizationId, id);
  }

  async deactivate(
    principal: Principal,
    id: string,
    reason: string | undefined,
  ): Promise<{ account: SchoolAdminAccountDto; changed: boolean; sessionsRevoked: number }> {
    return this.setStatus(principal, id, 'DEACTIVATED', reason);
  }

  async reactivate(
    principal: Principal,
    id: string,
    reason: string | undefined,
  ): Promise<{ account: SchoolAdminAccountDto; changed: boolean; sessionsRevoked: number }> {
    return this.setStatus(principal, id, 'ACTIVE', reason);
  }

  /**
   * Starts the normal password reset for the account: the same single-use, time-limited email
   * link as "forgot password", with its limits. Nothing secret comes back to the admin.
   */
  async triggerPasswordReset(
    principal: Principal,
    id: string,
  ): Promise<{ status: 'SENT' | 'FAILED'; method: 'email'; expiresAt: string | null }> {
    const organizationId = this.organizationOf(principal);
    const account = await this.load(organizationId, id);
    if (!account.allowedActions.includes('RESET_PASSWORD')) {
      throw AppError.conflict(this.resetRefusal(account));
    }
    const outcome = await this.resets.requestResetForAccount(id, principal.userId);
    await this.deps.audit.record({
      action: 'school-admins.password-reset.requested',
      outcome: outcome.status === 'SENT' ? 'success' : 'failure',
      resource: { type: 'user', id },
      tenant: { organizationId, schoolId: account.school?.id ?? null },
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

  async resendInvitation(principal: Principal, id: string): Promise<SchoolAdminAccountDto> {
    const organizationId = this.organizationOf(principal);
    const account = await this.load(organizationId, id);
    if (!account.school || account.school.status !== 'ACTIVE')
      throw new AppError('SCHOOL_INACTIVE');
    await this.accounts.resend(
      principal.userId,
      { organizationId, id: account.school.id, name: account.school.name },
      id,
    );
    return this.load(organizationId, id);
  }

  async history(principal: Principal, id: string): Promise<AuditHistoryDto> {
    const organizationId = this.organizationOf(principal);
    await this.load(organizationId, id);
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

  private async setStatus(
    principal: Principal,
    id: string,
    status: 'ACTIVE' | 'DEACTIVATED',
    reason: string | undefined,
  ) {
    const organizationId = this.organizationOf(principal);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SchoolAdminAccountsRepository(trx);
      const current = await repository.find(organizationId, id, { lock: true });
      if (!current) throw AppError.notFound('School Admin');
      const isDeactivated = DEACTIVATED_STATUSES.includes(current.status);
      if ((status === 'DEACTIVATED') === isDeactivated) {
        return { changed: false, revoked: 0, schoolId: current.school_id };
      }
      await repository.update(id, { status: status === 'ACTIVE' ? 'ACTIVE' : 'DISABLED' });
      const revoked =
        status === 'DEACTIVATED' ? await new DbSessionStore(trx).revokeAllForUser(id, 'ADMIN') : 0;
      return { changed: true, revoked, schoolId: current.school_id };
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action:
          status === 'DEACTIVATED'
            ? 'school-admins.account.deactivated'
            : 'school-admins.account.reactivated',
        outcome: 'success',
        resource: { type: 'user', id },
        tenant: { organizationId, schoolId: outcome.schoolId },
        metadata: {
          ...(reason ? { reason } : {}),
          ...(status === 'DEACTIVATED' ? { sessionsRevoked: outcome.revoked } : {}),
        },
      });
    }
    return {
      account: await this.load(organizationId, id),
      changed: outcome.changed,
      sessionsRevoked: outcome.revoked,
    };
  }

  /** Management is organization-level: school-scoped principals never get here. */
  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId != null) throw AppError.forbidden(undefined, 'school-scoped-principal');
    return tenant.organizationId;
  }

  /** The school, if it is an active school of the organization (the scope guard ran before). */
  private async activeSchool(organizationId: string, schoolId: string): Promise<SchoolRefDto> {
    const school = (await new SchoolsService(this.deps.db).refs(organizationId, [schoolId])).get(
      schoolId,
    );
    if (!school) throw AppError.forbidden(undefined, 'school-out-of-scope');
    if (school.status !== 'ACTIVE') throw new AppError('SCHOOL_INACTIVE');
    return school;
  }

  private async load(organizationId: string, id: string): Promise<SchoolAdminAccountDto> {
    const row = await new SchoolAdminAccountsRepository(this.deps.db).find(organizationId, id);
    if (!row) throw AppError.notFound('School Admin');
    const school = row.school_id
      ? ((await new SchoolsService(this.deps.db).refs(organizationId, [row.school_id])).get(
          row.school_id,
        ) ?? null)
      : null;
    return this.toDto(row, school);
  }

  private toDto(row: SchoolAdminAccountRow, school: SchoolRefDto | null): SchoolAdminAccountDto {
    const active = row.status === 'ACTIVE';
    const invitation = this.accounts.invitationDto(row, active);
    const schoolActive = school?.status === 'ACTIVE';
    const passwordSet = invitation === null || invitation.status === 'ACCEPTED';
    const access = !active
      ? 'ACCOUNT_DEACTIVATED'
      : !schoolActive
        ? 'SCHOOL_DEACTIVATED'
        : passwordSet
          ? 'CAN_SIGN_IN'
          : 'INVITATION_PENDING';
    const emailResets = this.deps.config.auth.passwordReset.methods.includes('email');
    const actions: SchoolAdminAction[] = ['EDIT'];
    actions.push(active ? 'DEACTIVATE' : 'REACTIVATE');
    if (active && schoolActive && passwordSet && emailResets) actions.push('RESET_PASSWORD');
    if (
      active &&
      schoolActive &&
      invitation &&
      invitation.status !== 'ACCEPTED' &&
      invitation.canResend
    ) {
      actions.push('RESEND_INVITATION');
    }
    return {
      id: row.id,
      name: row.display_name,
      email: row.email,
      mobile: row.mobile,
      username: row.username,
      school,
      status: active ? 'ACTIVE' : 'DEACTIVATED',
      access,
      invitation,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      lastLoginAt: row.last_login_at?.toISOString() ?? null,
      allowedActions: actions,
    };
  }

  private resetRefusal(account: SchoolAdminAccountDto): string {
    switch (account.access) {
      case 'ACCOUNT_DEACTIVATED':
        return 'This account is deactivated. Reactivate it before resetting the password.';
      case 'SCHOOL_DEACTIVATED':
        return 'The school is deactivated, so this account cannot sign in.';
      case 'INVITATION_PENDING':
        return 'This School Admin has not set a password yet. Send the invitation again instead.';
      default:
        return 'Password reset by email is not available for this account.';
    }
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}

const COLUMN_FIELDS: Readonly<Record<string, string>> = {
  display_name: 'name',
  email: 'email',
  mobile: 'mobile',
  username: 'username',
  school_id: 'schoolId',
};
