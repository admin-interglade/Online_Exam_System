import type { SessionRecord, SessionStore } from '../../common/security/session.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { SessionRevokedReason } from './auth.tables.js';

const COLUMNS = [
  'id',
  'user_id',
  'token_hash',
  'created_at',
  'last_seen_at',
  'expires_at',
  'revoked_at',
  'remember_me',
  'idle_timeout_minutes',
] as const;

/** PostgreSQL implementation of the foundation's SessionStore contract (`auth_sessions`). */
export class DbSessionStore implements SessionStore {
  constructor(private readonly db: DbExecutor) {}

  async create(
    record: Omit<SessionRecord, 'revokedAt'>,
    context: { ip?: string | null; userAgent?: string | null } = {},
  ): Promise<void> {
    await this.db
      .insertInto('auth_sessions')
      .values({
        id: record.id,
        user_id: record.userId,
        token_hash: record.tokenHash,
        remember_me: record.rememberMe,
        idle_timeout_minutes: record.idleTimeoutMinutes,
        created_at: record.createdAt,
        last_seen_at: record.lastSeenAt,
        expires_at: record.expiresAt,
        ip: context.ip?.slice(0, 64) ?? null,
        user_agent: context.userAgent?.slice(0, 512) ?? null,
      })
      .execute();
  }

  async findByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const row = await this.db
      .selectFrom('auth_sessions')
      .select(COLUMNS)
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      tokenHash: row.token_hash,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      rememberMe: row.remember_me,
      idleTimeoutMinutes: row.idle_timeout_minutes,
    };
  }

  async touch(sessionId: string, seenAt: Date): Promise<void> {
    await this.db
      .updateTable('auth_sessions')
      .set({ last_seen_at: seenAt })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  async revoke(sessionId: string, reason: SessionRevokedReason = 'LOGOUT'): Promise<void> {
    await this.db
      .updateTable('auth_sessions')
      .set({ revoked_at: new Date(), revoked_reason: reason })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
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
