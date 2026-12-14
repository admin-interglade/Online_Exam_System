import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';

import type { Role } from '../../common/constants/roles.js';
import type { Principal } from '../../common/security/principal.js';
import type { SessionRecord } from '../../common/security/session.js';
import type { TenantRef } from '../../common/security/tenant.js';
import { generateOpaqueToken, hashToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import type { Logger } from '../../observability/logger.js';
import { activeExamAttemptDeadline } from '../exams/index.js';
import { SESSION_POLICY_SETTING } from '../system-settings/index.js';

import { canSignIn, supportedRoles, tenantFor } from './access.js';
import { AccessRepository } from './access.repository.js';
import type { SessionRevokedReason } from './auth.tables.js';
import {
  evaluateSession,
  type IdlePolicy,
  idlePolicyFor,
  refreshDecision,
  type SessionVerdict,
} from './session-policy.js';
import { DbSessionStore } from './session-store.js';

/** last_seen_at is written at most this often per session, to keep reads cheap. */
const TOUCH_INTERVAL_MS = 60_000;
/** A 256-bit base64url token is 43 characters; anything far off is not ours. */
const MAX_TOKEN_LENGTH = 128;

/** Tokens to put in cookies. Never logged, never returned in a response body. */
export interface IssuedTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Cookie lifetimes in milliseconds; `undefined` = cookie ends with the browser session. */
  readonly accessCookieMaxAgeMs: number | undefined;
  readonly refreshCookieMaxAgeMs: number | undefined;
}

/** What the app needs to know about the session (no token, no identifier). */
export interface SessionSummary {
  readonly rememberMe: boolean;
  /** When the session ends if nothing else happens (idle or absolute expiry, or exam hold). */
  readonly expiresAt: Date;
  readonly absoluteExpiresAt: Date;
  readonly idleTimeoutSeconds: number;
  readonly idleWarningSeconds: number;
  /** Administrative session: the app tracks activity and warns before the idle timeout. */
  readonly idleTimeoutEnforced: boolean;
  /** An exam attempt in progress keeps this session valid until its deadline. */
  readonly examInProgress: boolean;
}

export type RefreshOutcome =
  | { readonly kind: 'rotated'; readonly tokens: IssuedTokens; readonly principal: Principal }
  /** Another request (another tab) has just rotated this token: valid, but no new cookies. */
  | { readonly kind: 'concurrent'; readonly principal: Principal }
  | { readonly kind: 'invalid' };

export interface PresentedTokens {
  readonly accessToken?: string | undefined;
  readonly refreshToken?: string | undefined;
}

export interface SessionServiceDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly config: Pick<AppConfig, 'auth' | 'security'>;
  readonly tenantSettings: TenantSettingsProvider;
  readonly logger?: Logger;
  readonly now?: () => Date;
}

interface AccountForPolicy {
  readonly organization_id: string;
  readonly school_id: string | null;
}

/** A usable token value from a cookie, or `undefined`. */
export function presentedToken(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' && value.length <= MAX_TOKEN_LENGTH
    ? value
    : undefined;
}

/**
 * Server-side sessions with access and refresh tokens (ADR 0002, ADR 0007).
 *
 * - Every protected request: `resolve` checks the access token's hash, revocation, access
 *   expiry, the idle and absolute expiry (with the exam exemption), and the account's status,
 *   then re-reads roles and permissions. Nothing but the opaque token comes from the client.
 * - Refresh (`GET /auth/me` when the access token has expired): `refresh` checks the refresh
 *   token the same way, under a row lock, before issuing new tokens. A rotated refresh token
 *   presented again after the grace window revokes the whole session (replay detection).
 * - Logout and password change revoke or rotate server-side; the cookies are only a carrier.
 */
export class SessionService {
  constructor(private readonly deps: SessionServiceDeps) {}

  // --- policy -----------------------------------------------------------------------------

  /** Idle policy for a user's session, including the organization's `auth.session-policy`. */
  async idlePolicy(
    account: AccountForPolicy,
    roles: readonly Role[],
    rememberMe: boolean,
  ): Promise<IdlePolicy> {
    const { session } = this.deps.config.security;
    const { login, sessionPolicy } = this.deps.config.auth;
    const tenant: TenantRef = {
      organizationId: account.organization_id,
      schoolId: account.school_id,
    };
    const override = await this.deps.tenantSettings.get(
      tenant,
      SESSION_POLICY_SETTING.key,
      SESSION_POLICY_SETTING.schema,
    );
    return idlePolicyFor(
      roles,
      rememberMe,
      {
        standardIdleMinutes: session.idleTimeoutMinutes,
        rememberMeIdleMinutes: login.rememberMe.idleTimeoutMinutes,
        adminIdleMinutes: sessionPolicy.adminIdleTimeoutMinutes,
        warningSeconds: sessionPolicy.idleWarningSeconds,
      },
      override ?? {},
    );
  }

  // --- sign-in ----------------------------------------------------------------------------

  /**
   * Creates a session inside the login transaction. Tokens this browser already held are
   * revoked first (rotation on login: a planted token is useless).
   */
  async issue(
    executor: DbExecutor,
    input: {
      readonly userId: string;
      readonly rememberMe: boolean;
      readonly idlePolicy: IdlePolicy;
      readonly existing: PresentedTokens;
      readonly ip: string | null;
      readonly userAgent: string | null;
      readonly fingerprint?: string | null;
      readonly now: Date;
    },
  ): Promise<{ tokens: IssuedTokens; expiresAt: Date; record: SessionRecord }> {
    const store = new DbSessionStore(executor);
    await this.revokePresented(store, input.existing, 'ROTATED');

    const { session } = this.deps.config.security;
    const ttlMinutes = input.rememberMe
      ? this.deps.config.auth.login.rememberMe.ttlMinutes
      : session.ttlMinutes;
    const now = input.now;
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
    const accessToken = generateOpaqueToken(32);
    const refreshToken = generateOpaqueToken(32);
    const record: SessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: hashToken(accessToken),
      accessExpiresAt: this.accessExpiry(now, expiresAt),
      refreshTokenHash: hashToken(refreshToken),
      previousRefreshTokenHash: null,
      refreshedAt: null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
      revokedAt: null,
      rememberMe: input.rememberMe,
      idleTimeoutMinutes: input.idlePolicy.idleTimeoutMinutes,
    };
    await store.create(record, {
      ip: input.ip,
      userAgent: input.userAgent,
      fingerprint: input.fingerprint ?? null,
    });
    return {
      tokens: this.cookieTokens(accessToken, refreshToken, record, now, null),
      expiresAt,
      record,
    };
  }

  // --- every request ----------------------------------------------------------------------

  /** Resolves the access token into a Principal, or `null` (401) when it does not authorize. */
  async resolve(accessToken: string | undefined): Promise<Principal | null> {
    if (!accessToken) return null;
    const store = new DbSessionStore(this.deps.db);
    const session = await store.findByTokenHash(hashToken(accessToken));
    if (!session || session.revokedAt) return null;

    const now = this.now();
    const verdict = await this.verdict(this.deps.db, session, now);
    if (!verdict.valid) {
      await this.expire(store, session, verdict.reason);
      return null;
    }
    // Expired access token: the session lives on, but the client must refresh first.
    if (session.accessExpiresAt <= now) return null;

    const resolved = await this.principalFor(this.deps.db, session, verdict);
    if (!resolved) return null;
    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      await store.touch(session.id, now);
    }
    return resolved.principal;
  }

  // --- refresh ----------------------------------------------------------------------------

  /**
   * Renews the access token with the refresh token. The session row is locked, so concurrent
   * refreshes of one session are serialized: one rotates, the others see the token it replaced
   * and are answered without new cookies (within the grace window) or treated as a replay.
   */
  async refresh(refreshToken: string | undefined): Promise<RefreshOutcome> {
    if (!refreshToken) return { kind: 'invalid' };
    const presentedHash = hashToken(refreshToken);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const store = new DbSessionStore(trx);
      const found = await store.lockByRefreshTokenHash(presentedHash);
      if (!found || found.record.revokedAt) return { kind: 'invalid' as const };
      const { record: session, match } = found;
      const now = this.now();

      const decision = refreshDecision(
        match,
        session.refreshedAt,
        now,
        this.deps.config.security.session.refreshReuseGraceSeconds,
      );
      if (decision === 'replay') {
        await store.revoke(session.id, 'REFRESH_REUSE');
        return { kind: 'replay' as const, session };
      }

      const verdict = await this.verdict(trx, session, now);
      if (!verdict.valid) {
        await store.revoke(session.id, 'EXPIRED');
        return { kind: 'expired' as const, session, reason: verdict.reason };
      }
      const resolved = await this.principalFor(trx, session, verdict);
      if (!resolved) return { kind: 'invalid' as const };
      const { principal, account } = resolved;
      if (decision === 'concurrent') return { kind: 'concurrent' as const, principal };

      // Re-read the policy, so a changed admin idle timeout reaches live sessions.
      const policy = await this.idlePolicy(account, principal.roles, session.rememberMe);
      const tokens = await this.rotateTokens(store, session, now, policy, presentedHash, verdict);
      if (!tokens) return { kind: 'invalid' as const };
      return {
        kind: 'rotated' as const,
        tokens,
        principal: {
          ...principal,
          expiresAt: new Date(
            Math.min(
              this.accessExpiry(now, session.expiresAt).getTime(),
              verdict.validUntil.getTime(),
            ),
          ),
        },
      };
    });

    if (outcome.kind === 'replay') {
      this.deps.logger?.warn(
        { sessionId: outcome.session.id },
        'rotated refresh token presented again; session revoked',
      );
      await this.recordRevoked(outcome.session, 'REFRESH_REUSE', 'failure');
      return { kind: 'invalid' };
    }
    if (outcome.kind === 'expired') {
      await this.recordExpired(outcome.session, outcome.reason);
      return { kind: 'invalid' };
    }
    return outcome;
  }

  /**
   * Gives the session new tokens (privilege change, e.g. password change), so any copy of the
   * old ones stops working. Returns `null` when the session is no longer active.
   */
  async rotate(sessionId: string): Promise<IssuedTokens | null> {
    return await withTransaction(this.deps.db, async (trx) => {
      const store = new DbSessionStore(trx);
      const session = await store.findById(sessionId);
      if (!session || session.revokedAt) return null;
      const now = this.now();
      const verdict = await this.verdict(trx, session, now);
      if (!verdict.valid) return null;
      const policy = {
        idleTimeoutMinutes: session.idleTimeoutMinutes,
        warningSeconds: 0,
        enforced: false,
      };
      // The old refresh token is not kept as "previous": it must not be usable at all now.
      return await this.rotateTokens(store, session, now, policy, null, verdict);
    });
  }

  // --- logout -----------------------------------------------------------------------------

  /**
   * Revokes the session behind either token (logout). Idempotent: unknown or already revoked
   * tokens are ignored. An expired access token still identifies its session, so signing out
   * after a long pause revokes the refresh token too.
   */
  async revoke(tokens: PresentedTokens, reason: SessionRevokedReason = 'LOGOUT'): Promise<void> {
    const store = new DbSessionStore(this.deps.db);
    const session = await this.findPresented(store, tokens);
    if (!session || session.revokedAt) return;
    if (await store.revoke(session.id, reason))
      await this.recordRevoked(session, reason, 'success');
  }

  // --- current user -----------------------------------------------------------------------

  /** The session facts the app shows and enforces in the UI (R7). */
  async summary(principal: Principal, account: AccountForPolicy): Promise<SessionSummary | null> {
    const session = await new DbSessionStore(this.deps.db).findById(principal.sessionId);
    if (!session || session.revokedAt) return null;
    const now = this.now();
    const deadline = await activeExamAttemptDeadline(this.deps.db, session.userId, now);
    const verdict = evaluateSession(
      session,
      now,
      deadline,
      this.deps.config.auth.sessionPolicy.examGraceSeconds,
    );
    if (!verdict.valid) return null;
    const policy = await this.idlePolicy(account, principal.roles, session.rememberMe);
    return {
      rememberMe: session.rememberMe,
      expiresAt: verdict.validUntil,
      absoluteExpiresAt: session.expiresAt,
      idleTimeoutSeconds: session.idleTimeoutMinutes * 60,
      idleWarningSeconds: policy.enforced
        ? Math.min(policy.warningSeconds, session.idleTimeoutMinutes * 60 - 1)
        : 0,
      // During an exam the exam's own lifecycle applies, not the admin inactivity timer.
      idleTimeoutEnforced: policy.enforced && !verdict.examInProgress,
      examInProgress: verdict.examInProgress,
    };
  }

  /** Summary of a session `issue` has just created (inside the same transaction). */
  async summaryOfNew(
    executor: DbExecutor,
    record: SessionRecord,
    policy: IdlePolicy,
  ): Promise<SessionSummary> {
    const now = record.createdAt;
    const deadline = await activeExamAttemptDeadline(executor, record.userId, now);
    const verdict = evaluateSession(
      record,
      now,
      deadline,
      this.deps.config.auth.sessionPolicy.examGraceSeconds,
    );
    const examInProgress = verdict.valid && verdict.examInProgress;
    return {
      rememberMe: record.rememberMe,
      expiresAt: verdict.valid ? verdict.validUntil : record.expiresAt,
      absoluteExpiresAt: record.expiresAt,
      idleTimeoutSeconds: record.idleTimeoutMinutes * 60,
      idleWarningSeconds: policy.warningSeconds,
      idleTimeoutEnforced: policy.enforced && !examInProgress,
      examInProgress,
    };
  }

  // --- internals --------------------------------------------------------------------------

  private async verdict(
    executor: DbExecutor,
    session: SessionRecord,
    now: Date,
  ): Promise<SessionVerdict> {
    const grace = this.deps.config.auth.sessionPolicy.examGraceSeconds;
    const own = evaluateSession(session, now, undefined, grace);
    if (own.valid) return own;
    // Timed out on its own terms: only an exam in progress can still hold it open.
    const deadline = await activeExamAttemptDeadline(executor, session.userId, now);
    return deadline ? evaluateSession(session, now, deadline, grace) : own;
  }

  private async principalFor(
    executor: DbExecutor,
    session: SessionRecord,
    verdict: Extract<SessionVerdict, { valid: true }>,
  ): Promise<{ principal: Principal; account: AccountForPolicy } | null> {
    const access = await new AccessRepository(executor).loadAccess(session.userId);
    const roles = supportedRoles(access?.roleCodes ?? []);
    if (!access || roles.length === 0 || !canSignIn(roles, access.account.status)) {
      await new DbSessionStore(executor).revoke(session.id, 'ACCOUNT_INACTIVE');
      return null;
    }
    const tenant = tenantFor(access.account, roles);
    if (tenant === undefined) return null;
    return {
      account: access.account,
      principal: {
        userId: session.userId,
        sessionId: session.id,
        roles,
        permissions: access.permissions,
        tenant,
        expiresAt: new Date(
          Math.min(session.accessExpiresAt.getTime(), verdict.validUntil.getTime()),
        ),
      },
    };
  }

  private async rotateTokens(
    store: DbSessionStore,
    session: SessionRecord,
    now: Date,
    policy: IdlePolicy,
    replacedRefreshHash: string | null,
    verdict: Extract<SessionVerdict, { valid: true }>,
  ): Promise<IssuedTokens | null> {
    const accessToken = generateOpaqueToken(32);
    const refreshToken = generateOpaqueToken(32);
    const accessExpiresAt = this.accessExpiry(now, session.expiresAt);
    const rotated = await store.rotate(session.id, {
      tokenHash: hashToken(accessToken),
      accessExpiresAt,
      refreshTokenHash: hashToken(refreshToken),
      previousRefreshTokenHash: replacedRefreshHash,
      rotatedAt: now,
      idleTimeoutMinutes: policy.idleTimeoutMinutes,
    });
    if (!rotated) return null;
    return this.cookieTokens(
      accessToken,
      refreshToken,
      session,
      now,
      verdict.examInProgress ? verdict.validUntil : null,
    );
  }

  /** The access token lives SESSION_ACCESS_TOKEN_TTL_MINUTES (refresh renews it). */
  private accessExpiry(now: Date, sessionExpiresAt: Date): Date {
    const ttl = this.deps.config.security.session.accessTokenTtlMinutes * 60_000;
    // Past the absolute expiry only an exam can keep the session; still issue a full token,
    // every request re-checks the session anyway.
    const end = Math.max(sessionExpiresAt.getTime(), now.getTime() + 1_000);
    return new Date(Math.min(now.getTime() + ttl, end));
  }

  private cookieTokens(
    accessToken: string,
    refreshToken: string,
    session: Pick<SessionRecord, 'rememberMe' | 'expiresAt'>,
    now: Date,
    examHoldUntil: Date | null,
  ): IssuedTokens {
    if (!session.rememberMe) {
      // Browser-session cookies: closing the browser signs out (the server expires them too).
      return {
        accessToken,
        refreshToken,
        accessCookieMaxAgeMs: undefined,
        refreshCookieMaxAgeMs: undefined,
      };
    }
    const until = Math.max(session.expiresAt.getTime(), examHoldUntil?.getTime() ?? 0);
    return {
      accessToken,
      refreshToken,
      accessCookieMaxAgeMs: this.deps.config.security.session.accessTokenTtlMinutes * 60_000,
      refreshCookieMaxAgeMs: Math.max(0, until - now.getTime()),
    };
  }

  /** The id of the live sign-in a browser already holds (null when none or revoked). */
  async presentedSessionId(executor: DbExecutor, tokens: PresentedTokens): Promise<string | null> {
    const found = await this.findPresented(new DbSessionStore(executor), tokens);
    return found && !found.revokedAt ? found.id : null;
  }

  private async findPresented(
    store: DbSessionStore,
    tokens: PresentedTokens,
  ): Promise<SessionRecord | null> {
    if (tokens.accessToken) {
      const byAccess = await store.findByTokenHash(hashToken(tokens.accessToken));
      if (byAccess) return byAccess;
    }
    if (tokens.refreshToken) {
      const hash = hashToken(tokens.refreshToken);
      // Not locked: revocation is a single idempotent update.
      const row = await this.deps.db
        .selectFrom('auth_sessions')
        .select('id')
        .where((eb) =>
          eb.or([
            eb('refresh_token_hash', '=', hash),
            eb('previous_refresh_token_hash', '=', hash),
          ]),
        )
        .executeTakeFirst();
      if (row) return await store.findById(row.id);
    }
    return null;
  }

  private async revokePresented(
    store: DbSessionStore,
    tokens: PresentedTokens,
    reason: SessionRevokedReason,
  ): Promise<void> {
    const previous = await this.findPresented(store, tokens);
    if (previous && !previous.revokedAt) await store.revoke(previous.id, reason);
  }

  private async expire(
    store: DbSessionStore,
    session: SessionRecord,
    reason: 'IDLE' | 'EXPIRED',
  ): Promise<void> {
    if (await store.revoke(session.id, 'EXPIRED')) await this.recordExpired(session, reason);
  }

  private async recordExpired(session: SessionRecord, reason: 'IDLE' | 'EXPIRED') {
    await this.deps.audit.record({
      action: 'auth.session.expired',
      outcome: 'success',
      actor: { type: 'user', id: session.userId },
      resource: { type: 'session', id: session.id },
      metadata: { reason, idleTimeoutMinutes: session.idleTimeoutMinutes },
    });
  }

  private async recordRevoked(
    session: SessionRecord,
    reason: SessionRevokedReason,
    outcome: 'success' | 'failure',
  ) {
    await this.deps.audit.record({
      action: 'auth.session.revoked',
      outcome,
      actor: { type: 'user', id: session.userId },
      resource: { type: 'session', id: session.id },
      metadata: { reason },
    });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
