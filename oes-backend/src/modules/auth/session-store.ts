import type { Selectable } from 'kysely';

import type { SessionRecord, SessionStore } from '../../common/security/session.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { AuthSessionsTable, SessionRevokedReason } from './auth.tables.js';

const COLUMNS = [
  'id',
  'user_id',
  'token_hash',
  'access_expires_at',
  'refresh_token_hash',
  'previous_refresh_token_hash',
  'refreshed_at',
  'created_at',
  'last_seen_at',
  'expires_at',
  'revoked_at',
  'remember_me',
  'idle_timeout_minutes',
] as const;

type SessionRow = Pick<Selectable<AuthSessionsTable>, (typeof COLUMNS)[number]>;

function toRecord(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    accessExpiresAt: row.access_expires_at,
    refreshTokenHash: row.refresh_token_hash,
    previousRefreshTokenHash: row.previous_refresh_token_hash,
    refreshedAt: row.refreshed_at,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    rememberMe: row.remember_me,
    idleTimeoutMinutes: row.idle_timeout_minutes,
  };
}

/** New token hashes for a session (refresh, password change). */
export interface TokenRotation {
  readonly tokenHash: string;
  readonly accessExpiresAt: Date;
  readonly refreshTokenHash: string;
  /** The refresh token being replaced, kept for concurrent-refresh grace and replay detection. */
  readonly previousRefreshTokenHash: string | null;
  readonly rotatedAt: Date;
  /** Idle timeout re-read from the current policy, so policy changes reach live sessions. */
  readonly idleTimeoutMinutes: number;
}

/** PostgreSQL implementation of the foundation's SessionStore contract (`auth_sessions`). */
export class DbSessionStore implements SessionStore {
  constructor(private readonly db: DbExecutor) {}

  async create(
    record: Omit<SessionRecord, 'revokedAt' | 'previousRefreshTokenHash' | 'refreshedAt'>,
    context: { ip?: string | null; userAgent?: string | null; fingerprint?: string | null } = {},
  ): Promise<void> {
    await this.db
      .insertInto('auth_sessions')
      .values({
        id: record.id,
        user_id: record.userId,
        token_hash: record.tokenHash,
        access_expires_at: record.accessExpiresAt,
        refresh_token_hash: record.refreshTokenHash,
        remember_me: record.rememberMe,
        idle_timeout_minutes: record.idleTimeoutMinutes,
        created_at: record.createdAt,
        last_seen_at: record.lastSeenAt,
        expires_at: record.expiresAt,
        ip: context.ip?.slice(0, 64) ?? null,
        user_agent: context.userAgent?.slice(0, 512) ?? null,
        device_fingerprint: context.fingerprint ?? null,
      })
      .execute();
  }

  /** Looks a session up by its access-token hash (the session cookie). */
  async findByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const row = await this.db
      .selectFrom('auth_sessions')
      .select(COLUMNS)
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async findById(sessionId: string): Promise<SessionRecord | null> {
    const row = await this.db
      .selectFrom('auth_sessions')
      .select(COLUMNS)
      .where('id', '=', sessionId)
      .executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  /**
   * Finds and row-locks the session a refresh token belongs to, whether it is the current
   * refresh token or the one the last rotation replaced. Call inside a transaction: the lock
   * serializes concurrent refreshes of one session, so only one of them rotates.
   */
  async lockByRefreshTokenHash(
    refreshTokenHash: string,
  ): Promise<{ record: SessionRecord; match: 'current' | 'previous' } | null> {
    const row = await this.db
      .selectFrom('auth_sessions')
      .select(COLUMNS)
      .where((eb) =>
        eb.or([
          eb('refresh_token_hash', '=', refreshTokenHash),
          eb('previous_refresh_token_hash', '=', refreshTokenHash),
        ]),
      )
      .orderBy('created_at', 'desc')
      .limit(1)
      .forUpdate()
      .executeTakeFirst();
    if (!row) return null;
    return {
      record: toRecord(row),
      match: row.refresh_token_hash === refreshTokenHash ? 'current' : 'previous',
    };
  }

  /** Replaces the session's tokens. Counts as activity (the user's request triggered it). */
  async rotate(sessionId: string, rotation: TokenRotation): Promise<boolean> {
    const result = await this.db
      .updateTable('auth_sessions')
      .set({
        token_hash: rotation.tokenHash,
        access_expires_at: rotation.accessExpiresAt,
        refresh_token_hash: rotation.refreshTokenHash,
        previous_refresh_token_hash: rotation.previousRefreshTokenHash,
        refreshed_at: rotation.rotatedAt,
        last_seen_at: rotation.rotatedAt,
        idle_timeout_minutes: rotation.idleTimeoutMinutes,
      })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  }

  async touch(sessionId: string, seenAt: Date): Promise<void> {
    await this.db
      .updateTable('auth_sessions')
      .set({ last_seen_at: seenAt })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  async revoke(sessionId: string, reason: SessionRevokedReason = 'LOGOUT'): Promise<boolean> {
    const result = await this.db
      .updateTable('auth_sessions')
      .set({ revoked_at: new Date(), revoked_reason: reason })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  }

  /**
   * Ends every active session of the user (password reset, admin action), optionally keeping
   * one (password change keeps the session that made it). Returns how many were ended.
   */
  async revokeAllForUser(
    userId: string,
    reason: SessionRevokedReason = 'ADMIN',
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    let query = this.db
      .updateTable('auth_sessions')
      .set({ revoked_at: new Date(), revoked_reason: reason })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null);
    if (options.exceptSessionId) query = query.where('id', '!=', options.exceptSessionId);
    const result = await query.executeTakeFirst();
    return Number(result.numUpdatedRows);
  }
}
