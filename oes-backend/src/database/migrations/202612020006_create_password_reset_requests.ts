import { type Kysely, sql } from 'kysely';

/**
 * Password recovery (R3, R4) and change (R5), owned by the auth module.
 *
 * - `password_reset_requests`: one row per reset message sent. A new request supersedes the
 *   user's previous open one (at most one open request per user, enforced by a partial unique
 *   index), so an older link or code stops working as soon as a new one is issued.
 *   `secret_hash` is SHA-256 of the emailed link token, or an HMAC of the SMS code keyed by a
 *   server secret. The link token and the code are never stored.
 *   A request is single-use: `consumed_at` is set in the same transaction that changes the
 *   password, under a row lock.
 * - `auth_sessions.revoked_reason` gains PASSWORD_RESET and PASSWORD_CHANGED.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('password_reset_requests')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('method', 'text', (col) => col.notNull())
    .addColumn('secret_hash', 'char(64)', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('attempt_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('delivery_status', 'text', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('consumed_at', 'timestamptz')
    .addColumn('invalidated_at', 'timestamptz')
    .addColumn('invalidated_reason', 'text')
    .addColumn('requested_ip', 'varchar(64)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_password_reset_requests_method', sql`method in ('email', 'mobile')`)
    .addCheckConstraint(
      'ck_password_reset_requests_delivery_status',
      sql`delivery_status in ('PENDING', 'SENT', 'FAILED')`,
    )
    .addCheckConstraint(
      'ck_password_reset_requests_invalidated_reason',
      sql`invalidated_reason is null or invalidated_reason in
        ('SUPERSEDED', 'ATTEMPTS_EXCEEDED', 'PASSWORD_CHANGED', 'DELIVERY_FAILED')`,
    )
    .addCheckConstraint('ck_password_reset_requests_attempts', sql`attempt_count >= 0`)
    .execute();

  // Email links are looked up by their hash.
  await sql`
    create unique index uq_password_reset_requests_secret_hash
      on password_reset_requests (secret_hash) where method = 'email'
  `.execute(db);
  // At most one open request per user.
  await sql`
    create unique index uq_password_reset_requests_open_per_user
      on password_reset_requests (user_id) where consumed_at is null and invalidated_at is null
  `.execute(db);
  // Per-account request counting (cooldown and window limit).
  await db.schema
    .createIndex('ix_password_reset_requests_user_created_at')
    .on('password_reset_requests')
    .columns(['user_id', 'created_at'])
    .execute();

  await sql`
    alter table auth_sessions
      drop constraint ck_auth_sessions_revoked_reason,
      add constraint ck_auth_sessions_revoked_reason check (revoked_reason is null or revoked_reason in
        ('LOGOUT', 'ROTATED', 'EXPIRED', 'ACCOUNT_INACTIVE', 'ADMIN', 'PASSWORD_RESET', 'PASSWORD_CHANGED'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    update auth_sessions set revoked_reason = 'ADMIN'
      where revoked_reason in ('PASSWORD_RESET', 'PASSWORD_CHANGED')
  `.execute(db);
  await sql`
    alter table auth_sessions
      drop constraint ck_auth_sessions_revoked_reason,
      add constraint ck_auth_sessions_revoked_reason check (revoked_reason is null or revoked_reason in
        ('LOGOUT', 'ROTATED', 'EXPIRED', 'ACCOUNT_INACTIVE', 'ADMIN'))
  `.execute(db);
  await db.schema.dropTable('password_reset_requests').execute();
}
