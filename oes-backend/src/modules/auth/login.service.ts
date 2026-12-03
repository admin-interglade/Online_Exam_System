import { randomUUID } from 'node:crypto';

import type { Kysely, Transaction } from 'kysely';

import { HEADERS } from '../../common/constants/headers.js';
import { type Role, ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import { generateOpaqueToken, hashToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { getCorrelationId } from '../../observability/request-context.js';

import { canSignIn, primaryRole, supportedRoles, tenantFor } from './access.js';
import { AccessRepository } from './access.repository.js';
import type { LoginFailureReason } from './auth.tables.js';
import { resolveLockoutPolicy } from './configured-limits.js';
import type { ContactVerificationService } from './contact-verification.service.js';
import type { AuthSessionDto, LoginBody } from './login.schemas.js';
import { identifierTypeOf, parseLoginIdentifier } from './login-identifier.js';
import { schoolActiveFor } from './school-access.js';
import { DbSessionStore } from './session-store.js';

export interface LoginContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** Token of a session this browser already holds; it is revoked (rotation on login). */
  readonly existingToken: string | undefined;
}

export type LoginOutcome =
  | {
      readonly kind: 'success';
      readonly session: AuthSessionDto;
      readonly token: string;
      /** Cookie lifetime: a persistent cookie for "Remember me", otherwise a browser-session cookie. */
      readonly cookieMaxAgeSeconds: number | undefined;
    }
  | { readonly kind: 'verification-required'; readonly userId: string };

export interface LoginServiceDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'security'>;
  readonly contactVerification: Pick<ContactVerificationService, 'checkStudentContactVerification'>;
  /** Organization overrides of the lockout limits (ADR 0011); environment defaults without it. */
  readonly tenantSettings?: TenantSettingsProvider;
  readonly now?: () => Date;
}

type Attempt =
  | { ok: true; userId: string; role: Role; session: AuthSessionDto; token: string }
  | { ok: false; userId: string | null; reason: LoginFailureReason; lockedUntil?: Date | null };

/**
 * Login (R2), current user (R7) and logout (R6) on the approved session architecture: an
 * opaque 256-bit token in an HttpOnly cookie, stored only as its SHA-256 hash, with an absolute
 * expiry and an idle timeout, rotated on login and revoked on logout (docs/security.md).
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
        ...(attempt.ok ? { role: attempt.role } : { reason: attempt.reason }),
      },
    });

    if (attempt.ok) {
      const { rememberMe } = attempt.session.session;
      return {
        kind: 'success',
        session: attempt.session,
        token: attempt.token,
        cookieMaxAgeSeconds: rememberMe
          ? this.deps.config.auth.login.rememberMe.ttlMinutes * 60
          : undefined,
      };
    }
    if (attempt.reason === 'VERIFICATION_REQUIRED' && attempt.userId) {
      return { kind: 'verification-required', userId: attempt.userId };
    }
    throw this.failureError(attempt, now);
  }

  /** Revokes the session behind `token` (if any). Idempotent: logging out twice is fine. */
  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const store = new DbSessionStore(this.deps.db);
    const session = await store.findByTokenHash(hashToken(token));
    if (!session || session.revokedAt) return;
    await store.revoke(session.id, 'LOGOUT');
    await this.deps.audit.record({
      action: 'auth.session.revoked',
      outcome: 'success',
      actor: { type: 'user', id: session.userId },
      resource: { type: 'session', id: session.id },
      metadata: { reason: 'LOGOUT' },
    });
  }

  /** R7: the signed-in user, rebuilt from the database for the current session. */
  async currentUser(principal: Principal): Promise<AuthSessionDto> {
    const access = await new AccessRepository(this.deps.db).loadAccess(principal.userId);
    if (!access) throw AppError.unauthenticated();
    const session = await this.deps.db
      .selectFrom('auth_sessions')
      .select('remember_me')
      .where('id', '=', principal.sessionId)
      .executeTakeFirst();
    return this.toSessionDto(access, principal.roles, {
      rememberMe: session?.remember_me ?? false,
      expiresAt: principal.expiresAt,
    });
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

    await repository.recordSuccess(account.id, now);
    if (this.deps.passwordHasher.needsRehash(account.password_hash)) {
      await trx
        .updateTable('users')
        .set({ password_hash: await this.deps.passwordHasher.hash(input.password) })
        .where('id', '=', account.id)
        .execute();
    }

    const { token, expiresAt } = await this.createSession(
      trx,
      account.id,
      input.rememberMe,
      context,
      now,
    );
    return {
      ok: true,
      userId: account.id,
      role,
      token,
      session: this.toSessionDto(access, roles, { rememberMe: input.rememberMe, expiresAt }),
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

  private async createSession(
    trx: Transaction<Database>,
    userId: string,
    rememberMe: boolean,
    context: LoginContext,
    now: Date,
  ) {
    const { session } = this.deps.config.security;
    const { rememberMe: extended } = this.deps.config.auth.login;
    const ttlMinutes = rememberMe ? extended.ttlMinutes : session.ttlMinutes;
    const idleTimeoutMinutes = rememberMe
      ? extended.idleTimeoutMinutes
      : session.idleTimeoutMinutes;
    const store = new DbSessionStore(trx);

    // Rotation: a session this browser already had is ended, so a planted token is useless.
    if (context.existingToken) {
      const previous = await store.findByTokenHash(hashToken(context.existingToken));
      if (previous && !previous.revokedAt) await store.revoke(previous.id, 'ROTATED');
    }

    const token = generateOpaqueToken(32);
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
    await store.create(
      {
        id: randomUUID(),
        userId,
        tokenHash: hashToken(token),
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
        rememberMe,
        idleTimeoutMinutes,
      },
      { ip: context.ip, userAgent: context.userAgent },
    );
    return {
      token,
      expiresAt: new Date(
        Math.min(expiresAt.getTime(), now.getTime() + idleTimeoutMinutes * 60_000),
      ),
    };
  }

  private toSessionDto(
    access: NonNullable<Awaited<ReturnType<AccessRepository['loadAccess']>>>,
    roles: readonly Role[],
    session: { rememberMe: boolean; expiresAt: Date },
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
      session: { rememberMe: session.rememberMe, expiresAt: session.expiresAt.toISOString() },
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
