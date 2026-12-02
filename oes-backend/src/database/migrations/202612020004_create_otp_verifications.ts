import { type Kysely, sql } from 'kysely';

/**
 * Contact verification by OTP (OES-34), owned by the auth module.
 *
 * - `users.email_verified` / `users.mobile_verified`: set only after a successful verification.
 * - `otp_verifications`: ONE challenge per user and contact type (unique). A resend replaces the
 *   code in place (new hash, new expiry), which invalidates the previous code and keeps the
 *   resend count and cooldown on one row, so they cannot be bypassed by starting over.
 *   Only an HMAC of the code is stored (`otp_hash`), never the code itself.
 * - `otp_verification_attempts`: one row per verification attempt and its result. The submitted
 *   code is never stored.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .addColumn('email_verified', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('mobile_verified', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();

  await db.schema
    .createTable('otp_verifications')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('otp_hash', 'varchar(64)', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('attempt_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('resend_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('last_sent_at', 'timestamptz', (col) => col.notNull())
    .addColumn('delivery_status', 'text', (col) => col.notNull())
    .addColumn('verified_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_otp_verifications_user_type', ['user_id', 'type'])
    .addCheckConstraint('ck_otp_verifications_type', sql`type in ('email', 'mobile')`)
    .addCheckConstraint(
      'ck_otp_verifications_delivery_status',
      sql`delivery_status in ('PENDING', 'SENT', 'FAILED')`,
    )
    .addCheckConstraint(
      'ck_otp_verifications_counts',
      sql`attempt_count >= 0 and resend_count >= 0`,
    )
    .execute();

  await sql`
    create trigger trg_otp_verifications_updated_at before update on otp_verifications
    for each row execute function set_updated_at()
  `.execute(db);

  await db.schema
    .createTable('otp_verification_attempts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('verification_id', 'uuid', (col) =>
      col.notNull().references('otp_verifications.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('result', 'text', (col) => col.notNull())
    .addColumn('correlation_id', 'varchar(128)')
    .addColumn('attempted_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_otp_verification_attempts_result',
      sql`result in ('SUCCESS', 'INVALID', 'EXPIRED', 'ATTEMPTS_EXCEEDED', 'ALREADY_VERIFIED')`,
    )
    .execute();

  await db.schema
    .createIndex('ix_otp_verification_attempts_verification_attempted_at')
    .on('otp_verification_attempts')
    .columns(['verification_id', 'attempted_at'])
    .execute();
  await db.schema
    .createIndex('ix_otp_verification_attempts_user_id')
    .on('otp_verification_attempts')
    .column('user_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('otp_verification_attempts').execute();
  await db.schema.dropTable('otp_verifications').execute();
  await db.schema
    .alterTable('users')
    .dropColumn('email_verified')
    .dropColumn('mobile_verified')
    .execute();
}
