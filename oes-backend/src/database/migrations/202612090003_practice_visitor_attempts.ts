import { type Kysely, sql } from 'kysely';

/**
 * Practice tests for visitors (no account).
 *
 * - `practice_attempts.student_id` becomes optional: a visitor's attempt has no student.
 * - `visitor_token_hash`: SHA-256 of the secret the visitor receives once, when the attempt is
 *   created, and sends on every later call. It is the only proof of ownership, so the secret
 *   itself is never stored. Unique, and set exactly when there is no student.
 * - `visitor_key_hash`: SHA-256 of the visitor's network address, only to count the daily
 *   allowance (`practice.visitor-daily-limit`). The address itself is not stored.
 *
 * Practice attempts stay in their own tables, so a visitor's or a student's practice result
 * can never reach `results` or any ranking.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table practice_attempts alter column student_id drop not null`.execute(db);
  await db.schema
    .alterTable('practice_attempts')
    .addColumn('visitor_token_hash', 'char(64)')
    .addColumn('visitor_key_hash', 'char(64)')
    .execute();
  await sql`
    alter table practice_attempts add constraint ck_practice_attempts_owner
      check (
        (student_id is not null and visitor_token_hash is null and visitor_key_hash is null)
        or (student_id is null and visitor_token_hash is not null and visitor_key_hash is not null)
      )
  `.execute(db);
  await sql`
    create unique index uq_practice_attempts_visitor_token
      on practice_attempts (visitor_token_hash) where visitor_token_hash is not null
  `.execute(db);
  await sql`
    create index ix_practice_attempts_visitor_key_started
      on practice_attempts (visitor_key_hash, started_at) where visitor_key_hash is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from practice_attempts where student_id is null`.execute(db);
  await sql`drop index if exists ix_practice_attempts_visitor_key_started`.execute(db);
  await sql`drop index if exists uq_practice_attempts_visitor_token`.execute(db);
  await sql`alter table practice_attempts drop constraint if exists ck_practice_attempts_owner`.execute(
    db,
  );
  await db.schema
    .alterTable('practice_attempts')
    .dropColumn('visitor_key_hash')
    .dropColumn('visitor_token_hash')
    .execute();
  await sql`alter table practice_attempts alter column student_id set not null`.execute(db);
}
