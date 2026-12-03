import { type Kysely, sql } from 'kysely';

/**
 * Access and refresh tokens on the server-side session (ADR 0007), owned by the auth module.
 *
 * - `token_hash` keeps its meaning: the SHA-256 of the short-lived access token (session cookie).
 * - `access_expires_at`: when that access token stops authorizing requests.
 * - `refresh_token_hash`: SHA-256 of the refresh token (HttpOnly cookie scoped to the auth
 *   routes). Rotated on every refresh.
 * - `previous_refresh_token_hash` + `refreshed_at`: the refresh token replaced by the last
 *   rotation. Presented again shortly after (a concurrent refresh from another tab) it is
 *   tolerated; presented later it is a replay, and the whole session is revoked.
 * - `revoked_reason` gains REFRESH_REUSE.
 *
 * Sessions created before this migration get no refresh token and an access token that ends
 * within 15 minutes (or earlier, at their absolute expiry); their users then sign in again.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('auth_sessions')
    .addColumn('access_expires_at', 'timestamptz')
    .addColumn('refresh_token_hash', 'char(64)')
    .addColumn('previous_refresh_token_hash', 'char(64)')
    .addColumn('refreshed_at', 'timestamptz')
    .execute();
  await sql`
    update auth_sessions
      set access_expires_at = least(expires_at, now() + interval '15 minutes')
  `.execute(db);
  await sql`
    alter table auth_sessions
      alter column access_expires_at set not null,
      add constraint uq_auth_sessions_refresh_token_hash unique (refresh_token_hash),
      drop constraint ck_auth_sessions_revoked_reason,
      add constraint ck_auth_sessions_revoked_reason check (revoked_reason is null or revoked_reason in
        ('LOGOUT', 'ROTATED', 'EXPIRED', 'ACCOUNT_INACTIVE', 'ADMIN', 'PASSWORD_RESET',
         'PASSWORD_CHANGED', 'REFRESH_REUSE'))
  `.execute(db);
  // Replay detection looks sessions up by the refresh token they replaced.
  await sql`
    create index ix_auth_sessions_previous_refresh_token_hash
      on auth_sessions (previous_refresh_token_hash)
      where previous_refresh_token_hash is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    update auth_sessions set revoked_reason = 'ADMIN' where revoked_reason = 'REFRESH_REUSE'
  `.execute(db);
  await sql`drop index ix_auth_sessions_previous_refresh_token_hash`.execute(db);
  await sql`
    alter table auth_sessions
      drop constraint uq_auth_sessions_refresh_token_hash,
      drop constraint ck_auth_sessions_revoked_reason,
      add constraint ck_auth_sessions_revoked_reason check (revoked_reason is null or revoked_reason in
        ('LOGOUT', 'ROTATED', 'EXPIRED', 'ACCOUNT_INACTIVE', 'ADMIN', 'PASSWORD_RESET',
         'PASSWORD_CHANGED'))
  `.execute(db);
  await db.schema
    .alterTable('auth_sessions')
    .dropColumn('access_expires_at')
    .dropColumn('refresh_token_hash')
    .dropColumn('previous_refresh_token_hash')
    .dropColumn('refreshed_at')
    .execute();
}
