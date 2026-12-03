import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { ROLES } from '../../common/constants/roles.js';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { canSignIn, supportedRoles, tenantFor } from './access.js';
import { AccessRepository } from './access.repository.js';
import type { PasswordResetMethod } from './auth.tables.js';
import { checkPassword, PASSWORD_ISSUE_MESSAGES, publicPasswordPolicy } from './password-policy.js';
import { PasswordResetRepository, type ResetRequestRow } from './password-reset.repository.js';
import type {
  ChangePasswordBody,
  ChangePasswordResultDto,
  ForgotPasswordBody,
  ForgotPasswordResultDto,
  ResetPasswordBody,
} from './password-reset.schemas.js';
import { sendPasswordResetNotification } from './password-reset-notification.js';
import {
  createResetCodeHasher,
  generateResetCode,
  generateResetToken,
  hashResetToken,
  RESET_TOKEN_PATTERN,
  type ResetCodeHasher,
} from './password-reset-secrets.js';
import { normalizeMobile } from './registration.rules.js';
import { schoolActiveFor } from './school-access.js';
import { DbSessionStore } from './session-store.js';

export interface PasswordResetDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'security'>;
  readonly logger: Logger;
  /** Injectable for tests. */
  readonly now?: () => Date;
}

/** Result of issuing a reset message (admin-triggered resets report it; self-service hides it). */
export type ResetIssueOutcome =
  | { status: 'SENT'; expiresAt: Date }
  | { status: 'FAILED' }
  | { status: 'SKIPPED'; reason: 'INELIGIBLE' | 'REQUEST_LIMIT' | 'COOLDOWN' };

export interface ResetContext {
  readonly ip: string | null;
}

const GENERIC_MESSAGES: Readonly<Record<PasswordResetMethod, string>> = {
  email:
    'If an account uses that email address, we have sent it a link to reset the password. Check your inbox and spam folder.',
  mobile:
    'If an account uses that mobile number, we have sent it a code to reset the password by SMS.',
};

const SAME_AS_CURRENT = 'Choose a password that is different from your current one.';

type Account = NonNullable<Awaited<ReturnType<PasswordResetRepository['lockAccount']>>>;

/** What happened inside a reset transaction; errors are thrown only after it commits. */
type ResetOutcome =
  | {
      kind: 'reset';
      userId: string;
      requestId: string;
      method: PasswordResetMethod;
      revoked: number;
    }
  | { kind: 'invalid'; reason: string; userId: string | null; requestId: string | null }
  | { kind: 'policy'; details: ErrorDetail[]; userId: string };

/**
 * Password recovery (R3 forgot-password, R4 reset-password) and change (R5).
 *
 * - **No enumeration.** forgot-password answers the same way, immediately, whether or not an
 *   account matched; the lookup, limits and delivery run after the response. reset-password
 *   gives one error (PASSWORD_RESET_INVALID) for unknown, wrong, expired and used credentials.
 * - **Single-use, time-bound secrets.** Each request stores only a hash and an expiry. A new
 *   request supersedes the previous one; using a request consumes it under a row lock in the
 *   same transaction that changes the password; SMS codes are voided after too many wrong tries.
 * - **Sessions.** A reset ends every session of the account and signs nobody in. A change ends
 *   every other session and keeps the one that made it.
 */
export class PasswordResetService {
  private readonly codeHasher: ResetCodeHasher;
  private dummyCodeHash: string | undefined;

  constructor(private readonly deps: PasswordResetDeps) {
    this.codeHasher = createResetCodeHasher(deps.config.security.cookieSecret);
  }

  /** The generic answer: identical for every request with this method. */
  acceptedResult(method: PasswordResetMethod): ForgotPasswordResultDto {
    const settings = this.settings();
    return {
      accepted: true,
      method,
      message: GENERIC_MESSAGES[method],
      policy: {
        linkTtlMinutes: settings.linkTtlMinutes,
        otpLength: settings.otpLength,
        otpTtlSeconds: settings.otpTtlSeconds,
        resendCooldownSeconds: settings.cooldownSeconds,
        maxResends: Math.max(0, settings.maxRequests - 1),
        password: publicPasswordPolicy(),
      },
    };
  }

  /**
   * R3. Validates the method, then answers at once. The account lookup, eligibility, per-account
   * limits and delivery happen in the background, so neither the response nor its timing says
   * whether an account exists. Failures there are logged, never returned.
   */
  requestReset(input: ForgotPasswordBody, context: ResetContext): ForgotPasswordResultDto {
    this.assertMethodEnabled(input.method);
    const contact =
      input.method === 'mobile' ? normalizeMobile(input.identifier) : input.identifier;
    setImmediate(() => {
      this.issue(input.method, contact, context).catch((error: unknown) => {
        this.deps.logger.error(
          { err: error, method: input.method },
          'password reset request failed',
        );
      });
    });
    return this.acceptedResult(input.method);
  }

  /** R4. Verifies the link token or SMS code, enforces the policy, then changes the password. */
  async resetPassword(input: ResetPasswordBody, context: ResetContext): Promise<void> {
    this.assertMethodEnabled(input.method);
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx): Promise<ResetOutcome> => {
      const repository = new PasswordResetRepository(trx);
      const found =
        input.method === 'email'
          ? await this.findLinkRequest(repository, input.token, now)
          : await this.findCodeRequest(repository, input.identifier, input.otp, now);
      if (!found.ok) {
        return {
          kind: 'invalid',
          reason: found.reason,
          userId: found.userId,
          requestId: found.requestId,
        };
      }
      const { request } = found;

      const account = await repository.lockAccount(request.user_id);
      if (!account || !(await this.isEligible(trx, account, request.method))) {
        return {
          kind: 'invalid',
          reason: 'INELIGIBLE',
          userId: request.user_id,
          requestId: request.id,
        };
      }

      const details = await this.policyProblems(input.newPassword, account);
      if (details.length > 0) return { kind: 'policy', details, userId: account.id };

      await repository.setPassword(
        account.id,
        await this.deps.passwordHasher.hash(input.newPassword),
      );
      await repository.consume(request.id, now);
      await repository.invalidateOpen(account.id, 'PASSWORD_CHANGED', now);
      const revoked = await new DbSessionStore(trx).revokeAllForUser(account.id, 'PASSWORD_RESET');
      return {
        kind: 'reset',
        userId: account.id,
        requestId: request.id,
        method: request.method,
        revoked,
      };
    });

    if (outcome.kind === 'reset') {
      await this.deps.audit.record({
        action: 'auth.password.reset',
        outcome: 'success',
        actor: { type: 'user', id: outcome.userId },
        resource: { type: 'user', id: outcome.userId },
        metadata: { method: outcome.method, sessionsRevoked: outcome.revoked, ip: context.ip },
      });
      return;
    }
    await this.deps.audit.record({
      action: 'auth.password.reset-failed',
      outcome: 'failure',
      actor: outcome.userId ? { type: 'user', id: outcome.userId } : { type: 'anonymous' },
      resource: {
        type: 'password-reset-request',
        id: outcome.kind === 'invalid' ? outcome.requestId : null,
      },
      metadata: {
        method: input.method,
        reason: outcome.kind === 'invalid' ? outcome.reason : 'PASSWORD_POLICY',
      },
    });
    if (outcome.kind === 'policy') throw AppError.validation(outcome.details);
    throw new AppError('PASSWORD_RESET_INVALID');
  }

  /** R5. The signed-in user proves the current password; other sessions are ended. */
  async changePassword(
    principal: Principal,
    input: ChangePasswordBody,
  ): Promise<ChangePasswordResultDto> {
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PasswordResetRepository(trx);
      const account = await repository.lockAccount(principal.userId);
      if (!account) throw AppError.unauthenticated();
      const currentOk = await this.deps.passwordHasher.verify(
        input.currentPassword,
        account.password_hash,
      );
      if (!currentOk) return { kind: 'wrong-current' as const };

      const details = await this.policyProblems(input.newPassword, account);
      if (details.length > 0) return { kind: 'policy' as const, details };

      const now = this.now();
      await repository.setPassword(
        account.id,
        await this.deps.passwordHasher.hash(input.newPassword),
      );
      await repository.invalidateOpen(account.id, 'PASSWORD_CHANGED', now);
      // Security policy: other sessions always end; this one too when configured. Otherwise
      // the controller gives this session fresh tokens (rotation on privilege change).
      const signOutCurrent = this.deps.config.auth.sessionPolicy.passwordChangeSignsOutCurrent;
      const store = new DbSessionStore(trx);
      const revoked = await store.revokeAllForUser(
        account.id,
        'PASSWORD_CHANGED',
        signOutCurrent ? {} : { exceptSessionId: principal.sessionId },
      );
      return {
        kind: 'changed' as const,
        revoked: signOutCurrent ? Math.max(0, revoked - 1) : revoked,
        signOutCurrent,
      };
    });

    await this.deps.audit.record({
      action: outcome.kind === 'changed' ? 'auth.password.changed' : 'auth.password.change-failed',
      outcome: outcome.kind === 'changed' ? 'success' : 'failure',
      actor: { type: 'user', id: principal.userId },
      tenant: principal.tenant,
      resource: { type: 'user', id: principal.userId },
      metadata:
        outcome.kind === 'changed'
          ? { otherSessionsRevoked: outcome.revoked, currentSessionEnded: outcome.signOutCurrent }
          : { reason: outcome.kind === 'policy' ? 'PASSWORD_POLICY' : 'WRONG_CURRENT_PASSWORD' },
    });

    if (outcome.kind === 'wrong-current') {
      throw new AppError('CURRENT_PASSWORD_INCORRECT', {
        details: [{ field: 'body.currentPassword', issue: 'The current password is incorrect.' }],
      });
    }
    if (outcome.kind === 'policy') throw AppError.validation(outcome.details);
    return {
      status: 'PASSWORD_CHANGED',
      otherSessionsRevoked: outcome.revoked,
      nextStep: outcome.signOutCurrent ? 'SIGN_IN' : 'CONTINUE',
    };
  }

  // --- R3 background work ---------------------------------------------------------------------

  private async issue(method: PasswordResetMethod, contact: string, context: ResetContext) {
    const found = await new PasswordResetRepository(this.deps.db).findAccountByContact(
      method,
      contact,
    );
    if (!found) {
      await this.deps.audit.record({
        action: 'auth.password-reset.skipped',
        outcome: 'failure',
        actor: { type: 'anonymous' },
        resource: { type: 'user', id: null },
        metadata: { method, reason: 'UNKNOWN_ACCOUNT' },
      });
      return;
    }
    await this.issueFor(found.id, method, context);
  }

  /**
   * An administrator starts the reset for an account they manage (School Admin management,
   * ADR 0009). Same rules, limits and email link as a self-service request; the admin never sees
   * the link. Returns what happened so the admin can be told honestly.
   */
  async requestResetForAccount(userId: string, actorId: string): Promise<ResetIssueOutcome> {
    return this.issueFor(userId, 'email', { ip: null }, actorId);
  }

  private async issueFor(
    userId: string,
    method: PasswordResetMethod,
    context: ResetContext,
    requestedBy: string | null = null,
  ): Promise<ResetIssueOutcome> {
    const settings = this.settings();
    const now = this.now();
    const actor = (id: string | null) =>
      requestedBy
        ? { type: 'user' as const, id: requestedBy }
        : id
          ? { type: 'user' as const, id }
          : { type: 'anonymous' as const };

    const issued = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PasswordResetRepository(trx);
      // The row lock serializes concurrent requests for one account, so limits hold.
      const account = await repository.lockAccount(userId);
      if (!account || !(await this.isEligible(trx, account, method))) {
        return { skipped: 'INELIGIBLE' as const, userId: account ? account.id : null };
      }

      const since = new Date(now.getTime() - settings.windowMinutes * 60_000);
      const recent = await repository.recentRequests(account.id, since);
      if (recent.count >= settings.maxRequests) {
        return { skipped: 'REQUEST_LIMIT' as const, userId: account.id };
      }
      if (
        recent.latest &&
        now.getTime() - new Date(recent.latest).getTime() < settings.cooldownSeconds * 1000
      ) {
        return { skipped: 'COOLDOWN' as const, userId: account.id };
      }

      await repository.invalidateOpen(account.id, 'SUPERSEDED', now);
      const id = randomUUID();
      const secret =
        method === 'email'
          ? generateResetToken()
          : (() => {
              const code = generateResetCode(settings.otpLength);
              return { token: code, hash: this.codeHasher.hash(id, code) };
            })();
      const ttlMs =
        method === 'email' ? settings.linkTtlMinutes * 60_000 : settings.otpTtlSeconds * 1000;
      await repository.insert({
        id,
        user_id: account.id,
        method,
        secret_hash: secret.hash,
        expires_at: new Date(now.getTime() + ttlMs),
        requested_ip: context.ip?.slice(0, 64) ?? null,
      });
      return { skipped: null, userId: account.id, id, secret: secret.token, account };
    });

    if (issued.skipped !== null) {
      await this.deps.audit.record({
        action: 'auth.password-reset.skipped',
        outcome: 'failure',
        actor: actor(issued.userId),
        resource: { type: 'user', id: issued.userId },
        metadata: { method, reason: issued.skipped, byAdmin: requestedBy !== null },
      });
      return { status: 'SKIPPED', reason: issued.skipped };
    }
    const expiresAt = new Date(
      now.getTime() +
        (method === 'email' ? settings.linkTtlMinutes * 60_000 : settings.otpTtlSeconds * 1000),
    );

    const repository = new PasswordResetRepository(this.deps.db);
    try {
      await sendPasswordResetNotification(
        this.deps.integrations,
        method === 'email'
          ? {
              method,
              destination: issued.account.email,
              link: this.resetLink(issued.secret),
              ttlMinutes: settings.linkTtlMinutes,
              idempotencyKey: `password-reset:${issued.id}`,
            }
          : {
              method,
              destination: issued.account.mobile,
              code: issued.secret,
              ttlSeconds: settings.otpTtlSeconds,
              idempotencyKey: `password-reset:${issued.id}`,
            },
      );
    } catch (error: unknown) {
      await repository.recordDelivery(issued.id, 'FAILED', this.now());
      // Never the link, code or destination.
      this.deps.logger.warn(
        { err: error, requestId: issued.id, method },
        'password reset delivery failed',
      );
      await this.deps.audit.record({
        action: 'auth.password-reset.delivery-failed',
        outcome: 'failure',
        actor: actor(issued.userId),
        resource: { type: 'password-reset-request', id: issued.id },
        metadata: { method, userId: issued.userId, byAdmin: requestedBy !== null },
      });
      return { status: 'FAILED' };
    }
    await repository.recordDelivery(issued.id, 'SENT', this.now());
    await this.deps.audit.record({
      action: 'auth.password-reset.requested',
      outcome: 'success',
      actor: actor(issued.userId),
      resource: { type: 'password-reset-request', id: issued.id },
      metadata: { method, userId: issued.userId, byAdmin: requestedBy !== null },
    });
    return { status: 'SENT', expiresAt };
  }

  // --- R4 credential checks -------------------------------------------------------------------

  private async findLinkRequest(repository: PasswordResetRepository, token: string, now: Date) {
    if (!RESET_TOKEN_PATTERN.test(token)) return this.miss('MALFORMED_TOKEN', null, null);
    const request = await repository.lockByTokenHash(hashResetToken(token));
    if (!request) return this.miss('UNKNOWN_TOKEN', null, null);
    const unusable = this.unusableReason(request, now);
    if (unusable) return this.miss(unusable, request.user_id, request.id);
    return { ok: true as const, request };
  }

  private async findCodeRequest(
    repository: PasswordResetRepository,
    identifier: string,
    code: string,
    now: Date,
  ) {
    const account = await repository.findAccountByContact('mobile', normalizeMobile(identifier));
    const request = account ? await repository.lockOpenMobileRequest(account.id) : undefined;
    if (!account || !request) {
      // Same HMAC work as a real check, so timing does not reveal unknown numbers.
      this.codeHasher.matches(randomUUID(), code, this.getDummyCodeHash());
      return this.miss('NO_OPEN_REQUEST', account?.id ?? null, null);
    }
    const unusable = this.unusableReason(request, now);
    if (unusable) return this.miss(unusable, account.id, request.id);

    const { otpMaxAttempts } = this.settings();
    if (!this.codeHasher.matches(request.id, code, request.secret_hash)) {
      await repository.recordWrongCode(request.id, request.attempt_count + 1, otpMaxAttempts, now);
      return this.miss('WRONG_CODE', account.id, request.id);
    }
    return { ok: true as const, request };
  }

  private unusableReason(request: ResetRequestRow, now: Date): string | null {
    if (request.consumed_at) return 'ALREADY_USED';
    if (request.invalidated_at) return request.invalidated_reason ?? 'INVALIDATED';
    if (request.expires_at.getTime() <= now.getTime()) return 'EXPIRED';
    if (request.attempt_count >= this.settings().otpMaxAttempts) return 'ATTEMPTS_EXCEEDED';
    return null;
  }

  private miss(reason: string, userId: string | null, requestId: string | null) {
    return { ok: false as const, reason, userId, requestId };
  }

  // --- shared ---------------------------------------------------------------------------------

  /**
   * Who may recover a password: an account with a supported role whose status may sign in
   * (all four roles). Students must have verified the contact method (OES-34) so a link or code
   * only goes to a proven address; admin contacts are provisioned by the organization.
   */
  private async isEligible(
    db: DbExecutor,
    account: Account,
    method: PasswordResetMethod,
  ): Promise<boolean> {
    const access = await new AccessRepository(db).loadAccess(account.id);
    const roles = supportedRoles(access?.roleCodes ?? []);
    if (roles.length === 0) return false;
    if (!canSignIn(roles, account.status, await schoolActiveFor(db, account, roles))) return false;
    if (tenantFor(account, roles) === undefined) return false;
    const studentOnly = roles.every((role) => role === ROLES.STUDENT);
    if (!studentOnly) return true;
    return method === 'email' ? account.email_verified : account.mobile_verified;
  }

  private async policyProblems(password: string, account: Account): Promise<ErrorDetail[]> {
    const issues = checkPassword(password, account).map((issue) => ({
      field: 'body.newPassword',
      issue: PASSWORD_ISSUE_MESSAGES[issue],
    }));
    if (
      issues.length === 0 &&
      (await this.deps.passwordHasher.verify(password, account.password_hash))
    ) {
      issues.push({ field: 'body.newPassword', issue: SAME_AS_CURRENT });
    }
    return issues;
  }

  private assertMethodEnabled(method: PasswordResetMethod): void {
    if (!this.settings().methods.includes(method)) {
      throw AppError.validation([
        { field: 'body.method', issue: 'This recovery method is not available.' },
      ]);
    }
  }

  private resetLink(token: string): string {
    const url = new URL(this.settings().resetUrl);
    url.searchParams.set('token', token);
    return url.toString();
  }

  private getDummyCodeHash(): string {
    this.dummyCodeHash ??= this.codeHasher.hash(randomUUID(), '000000');
    return this.dummyCodeHash;
  }

  private settings() {
    return this.deps.config.auth.passwordReset;
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
