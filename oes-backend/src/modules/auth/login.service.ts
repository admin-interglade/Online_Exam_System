import type { Kysely, Transaction } from 'kysely';

import { HEADERS } from '../../common/constants/headers.js';
import { type Role, ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import { generateOpaqueToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { logEvent } from '../../observability/logger.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { getCorrelationId } from '../../observability/request-context.js';
import { enforceSingleSessionOnSignIn } from '../exams/index.js';

import { canSignIn, primaryRole, supportedRoles, tenantFor } from './access.js';
import { AccessRepository } from './access.repository.js';
import type { LoginFailureReason } from './auth.tables.js';
import { resolveLockoutPolicy } from './configured-limits.js';
import type { ContactVerificationService } from './contact-verification.service.js';
import type { AuthSessionDto, LoginBody } from './login.schemas.js';
import { identifierTypeOf, parseLoginIdentifier } from './login-identifier.js';
import { schoolActiveFor } from './school-access.js';
import type {
  IssuedTokens,
  PresentedTokens,
  SessionService,
  SessionSummary,
} from './session.service.js';

export interface LoginContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** Browser device hash (X-Device-Fingerprint), when the browser sent one. */
  readonly fingerprint?: string | null;
  /** Tokens of a session this browser already holds; it is revoked (rotation on login). */
  readonly existing: PresentedTokens;
}

export type LoginOutcome =
  | {
      readonly kind: 'success';
      readonly session: AuthSessionDto;
      /** Access and refresh tokens for the HttpOnly cookies; never put in a response body. */
      readonly tokens: IssuedTokens;
    }
  | { readonly kind: 'verification-required'; readonly userId: string };

export interface LoginServiceDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'security'>;
  readonly contactVerification: Pick<ContactVerificationService, 'checkStudentContactVerification'>;
  readonly tenantSettings?: TenantSettingsProvider;
  readonly sessions: SessionService;
  readonly now?: () => Date;
}

type Attempt =
  | {
      ok: true;
      userId: string;
      role: Role;
      session: AuthSessionDto;
      tokens: IssuedTokens;
      /** Sign-ins of the student ended because this one replaced them (running exam). */
      revokedSessions: number;
    }
  | { ok: false; userId: string | null; reason: LoginFailureReason; lockedUntil?: Date | null };

/**
 * Login (R2), current user (R7) and logout (R6) on the approved session architecture: opaque
 * 256-bit access and refresh tokens in HttpOnly cookies, stored only as SHA-256 hashes, with an
 * absolute expiry and an idle timeout, rotated on login and refresh and revoked on logout
 * (docs/security.md, ADR 0007). Session mechanics live in `SessionService`.
 */
export class LoginService {
  private dummyHash: Promise<string> | undefined;

  constructor(private readonly deps: LoginServiceDeps) {}

  async login(input: LoginBody, context: LoginContext): Promise<LoginOutcome> {
    const now = this.now();
    const identifier = parseLoginIdentifier(input.identifier);
    const identifierType = identifier?.type ?? identifierTypeOf(input.identifier);

    const attempt = await withTransaction(this.deps.db, async (trx) => {
      const repository = new AccessRepository(trx);
      const result = await this.authenticate(repository, trx, input, context, now);
      await repository.recordLoginEvent({
        user_id: result.userId,
        identifier_type: identifierType,
        result: result.ok ? 'SUCCESS' : 'FAILURE',
        failure_reason: result.ok ? null : result.reason,
        role: result.ok ? result.role : null,
        remember_me: input.rememberMe,
        ip: context.ip?.slice(0, 64) ?? null,
        user_agent: context.userAgent?.slice(0, 512) ?? null,
        correlation_id: getCorrelationId() ?? null,
      });
      return result;
    });

    await this.deps.audit.record({
      action: attempt.ok ? 'auth.session.created' : 'auth.login.failed',
      outcome: attempt.ok ? 'success' : 'failure',
      actor: attempt.userId ? { type: 'user', id: attempt.userId } : { type: 'anonymous' },
      tenant: null,
      resource: { type: 'user', id: attempt.userId },
      metadata: {
        identifierType,
        rememberMe: input.rememberMe,
        ...(attempt.ok
          ? {
              role: attempt.role,
              ...(attempt.revokedSessions > 0
                ? { examSessionsReplaced: attempt.revokedSessions }
                : {}),
            }
          : { reason: attempt.reason }),
      },
    });

    // Security event for the log platform (no identifier, password or token: ids and reasons only).
    if (attempt.ok) {
      getMetrics().increment(M.authLogin, { result: 'success' });
      logEvent('auth.login.succeeded', 'Login succeeded', {
        userId: attempt.userId,
        role: attempt.role,
        ...(attempt.revokedSessions > 0 ? { replacedSessions: attempt.revokedSessions } : {}),
      });
    } else {
      getMetrics().increment(M.authLogin, { result: 'failure' });
      getMetrics().increment(M.authFailure, { reason: attempt.reason.toLowerCase() });
      logEvent(
        attempt.reason === 'ACCOUNT_LOCKED' ? 'auth.account.locked' : 'auth.login.failed',
        attempt.reason === 'ACCOUNT_LOCKED' ? 'Login refused: account locked' : 'Login failed',
        { userId: attempt.userId, errorCode: attempt.reason, identifierType },
        'warn',
      );
    }

    if (attempt.ok) {
      return { kind: 'success', session: attempt.session, tokens: attempt.tokens };
    }
    if (attempt.reason === 'VERIFICATION_REQUIRED' && attempt.userId) {
      return { kind: 'verification-required', userId: attempt.userId };
    }
    throw this.failureError(attempt, now);
  }

  /**
   * Revokes the session behind either token (if any), server-side. Idempotent: logging out
   * twice, or with an expired access token, is fine.
   */
  async logout(tokens: PresentedTokens): Promise<void> {
    await this.deps.sessions.revoke(tokens, 'LOGOUT');
    logEvent('auth.logout', 'Logout');
  }

  /** R7: the signed-in user, rebuilt from the database for the current session. */
  async currentUser(principal: Principal): Promise<AuthSessionDto> {
    const access = await new AccessRepository(this.deps.db).loadAccess(principal.userId);
    if (!access) throw AppError.unauthenticated();
    const summary = await this.deps.sessions.summary(principal, access.account);
    if (!summary) throw AppError.unauthenticated();
    return this.toSessionDto(access, principal.roles, summary);
  }

  private async authenticate(
    repository: AccessRepository,
    trx: Transaction<Database>,
    input: LoginBody,
    context: LoginContext,
    now: Date,
  ): Promise<Attempt> {
    const identifier = parseLoginIdentifier(input.identifier);
    const account = identifier ? await repository.lockAccountByIdentifier(identifier) : undefined;

    if (!account) {
      // Same work as a real check, so response time does not reveal unknown accounts.
      await this.deps.passwordHasher.verify(input.password, await this.getDummyHash());
      return { ok: false, userId: null, reason: 'INVALID_CREDENTIALS' };
    }

    if (account.locked_until && account.locked_until > now) {
      return {
        ok: false,
        userId: account.id,
        reason: 'ACCOUNT_LOCKED',
        lockedUntil: account.locked_until,
      };
    }

    const passwordOk = await this.deps.passwordHasher.verify(input.password, account.password_hash);
    if (!passwordOk) return this.registerFailure(repository, account, now);

    // Correct password from here on: the failure streak ends whatever happens next.
    const access = await repository.loadAccess(account.id);
    const roles = supportedRoles(access?.roleCodes ?? []);
    const role = primaryRole(roles);
    if (!access || !role || tenantFor(access.account, roles) === undefined) {
      await repository.clearFailures(account.id);
      return { ok: false, userId: account.id, reason: 'NO_ROLE' };
    }
    if (
      !canSignIn(roles, access.account.status, await schoolActiveFor(trx, access.account, roles))
    ) {
      await repository.clearFailures(account.id);
      return { ok: false, userId: account.id, reason: 'ACCOUNT_DISABLED' };
    }
    if (role === ROLES.STUDENT) {
      const verification = await this.deps.contactVerification.checkStudentContactVerification(
        account.id,
      );
      if (!verification.complete) {
        await repository.clearFailures(account.id);
        return { ok: false, userId: account.id, reason: 'VERIFICATION_REQUIRED' };
      }
    }

    // One active exam session: a student with a running exam signing in from a second device.
    let revokedSessions = 0;
    if (role === ROLES.STUDENT) {
      const decision = await enforceSingleSessionOnSignIn(trx, {
        userId: account.id,
        now,
        existingSessionId: await this.deps.sessions.presentedSessionId(trx, context.existing),
        origin: {
          ip: context.ip,
          userAgent: context.userAgent,
          fingerprint: context.fingerprint ?? null,
        },
      });
      if (decision.kind === 'blocked') {
        await repository.clearFailures(account.id);
        return { ok: false, userId: account.id, reason: 'ACTIVE_EXAM_SESSION' };
      }
      if (decision.kind === 'terminated') revokedSessions = decision.revokedSessions;
    }

    await repository.recordSuccess(account.id, now);
    if (this.deps.passwordHasher.needsRehash(account.password_hash)) {
      await trx
        .updateTable('users')
        .set({ password_hash: await this.deps.passwordHasher.hash(input.password) })
        .where('id', '=', account.id)
        .execute();
    }

    const policy = await this.deps.sessions.idlePolicy(access.account, roles, input.rememberMe);
    const issued = await this.deps.sessions.issue(trx, {
      userId: account.id,
      rememberMe: input.rememberMe,
      idlePolicy: policy,
      existing: context.existing,
      ip: context.ip,
      userAgent: context.userAgent,
      fingerprint: context.fingerprint ?? null,
      now,
    });
    const summary = await this.deps.sessions.summaryOfNew(trx, issued.record, policy);
    return {
      ok: true,
      userId: account.id,
      role,
      revokedSessions,
      tokens: issued.tokens,
      session: this.toSessionDto(access, roles, summary),
    };
  }

  private async registerFailure(
    repository: AccessRepository,
    account: {
      id: string;
      organization_id: string;
      failed_login_count: number;
      last_failed_login_at: Date | null;
      locked_until: Date | null;
    },
    now: Date,
  ): Promise<Attempt> {
    const { maxAttempts, durationMinutes, resetWindowMinutes } = await resolveLockoutPolicy(
      this.deps.config.auth.login.lockout,
      this.deps.tenantSettings,
      account.organization_id,
    );
    const lockExpired = account.locked_until !== null && account.locked_until <= now;
    const inWindow =
      account.last_failed_login_at !== null &&
      now.getTime() - account.last_failed_login_at.getTime() < resetWindowMinutes * 60_000;
    const count = (inWindow && !lockExpired ? account.failed_login_count : 0) + 1;
    const lockedUntil =
      count >= maxAttempts ? new Date(now.getTime() + durationMinutes * 60_000) : null;
    await repository.recordFailure(account.id, { count, at: now, lockedUntil });
    return lockedUntil
      ? { ok: false, userId: account.id, reason: 'ACCOUNT_LOCKED', lockedUntil }
      : { ok: false, userId: account.id, reason: 'INVALID_CREDENTIALS' };
  }

  private toSessionDto(
    access: NonNullable<Awaited<ReturnType<AccessRepository['loadAccess']>>>,
    roles: readonly Role[],
    session: SessionSummary,
  ): AuthSessionDto {
    const { account } = access;
    const dashboard = primaryRole(roles);
    if (!dashboard) throw AppError.unauthenticated();
    return {
      user: {
        id: account.id,
        displayName: account.display_name ?? account.full_name ?? account.username ?? 'Student',
        username: account.username,
        roles: [...roles],
        permissions: access.permissions,
        status: account.status,
        emailVerified: account.email_verified,
        mobileVerified: account.mobile_verified,
        organizationId: account.organization_id,
        schoolId: account.school_id,
      },
      dashboard,
      session: {
        rememberMe: session.rememberMe,
        expiresAt: session.expiresAt.toISOString(),
        absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
        idleTimeoutSeconds: session.idleTimeoutSeconds,
        idleWarningSeconds: session.idleWarningSeconds,
        idleTimeoutEnforced: session.idleTimeoutEnforced,
        examInProgress: session.examInProgress,
      },
    };
  }

  private failureError(attempt: Extract<Attempt, { ok: false }>, now: Date): AppError {
    switch (attempt.reason) {
      case 'ACCOUNT_LOCKED': {
        const seconds = attempt.lockedUntil
          ? Math.max(1, Math.ceil((attempt.lockedUntil.getTime() - now.getTime()) / 1000))
          : undefined;
        return new AppError('ACCOUNT_LOCKED', {
          ...(seconds ? { headers: { [HEADERS.RETRY_AFTER]: String(seconds) } } : {}),
        });
      }
      case 'ACTIVE_EXAM_SESSION':
        return new AppError('ACTIVE_EXAM_SESSION');
      case 'ACCOUNT_DISABLED':
      case 'NO_ROLE':
        return new AppError('ACCOUNT_DISABLED');
      default:
        return new AppError('INVALID_CREDENTIALS');
    }
  }

  /** A real scrypt hash of a throwaway value, computed once, for timing-safe misses. */
  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.deps.passwordHasher.hash(generateOpaqueToken(16));
    return this.dummyHash;
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
