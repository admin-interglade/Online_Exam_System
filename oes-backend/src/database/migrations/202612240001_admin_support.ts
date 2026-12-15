import { type Kysely, sql } from 'kysely';

/**
 * Admin support lookup and log retention (docs/admin-support-api.md, docs/log-retention.md).
 *
 * - Permission `support:read` (Portal, Organization and School Admin; a School Admin is still
 *   refused unless the organization switches `support.school-admin-access` on).
 * - `ix_auth_sessions_user_revoked`: the attempt timeline reads the sessions a student ended.
 * - `ix_exam_attempts_student_started`: the attempts of one student, newest first.
 * - `retention_runs`: one row per table and sweep of the retention job (what it matched and
 *   deleted, or would have deleted in a dry run).
 */
const SUPPORT_READ = 'support:read';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create index if not exists ix_auth_sessions_user_revoked
      on auth_sessions (user_id, revoked_at) where revoked_at is not null
  `.execute(db);
  await sql`
    create index if not exists ix_exam_attempts_student_started
      on exam_attempts (student_id, started_at desc)
  `.execute(db);

  await sql`
    create table retention_runs (
      id uuid primary key default gen_random_uuid(),
      table_name varchar(100) not null,
      retention_days integer not null,
      cutoff timestamptz not null,
      matched bigint not null default 0,
      deleted bigint not null default 0,
      dry_run boolean not null,
      started_at timestamptz not null default now(),
      finished_at timestamptz,
      error text,
      constraint ck_retention_runs_days check (retention_days >= 1),
      constraint ck_retention_runs_counts check (matched >= 0 and deleted >= 0)
    )
  `.execute(db);
  await sql`
    create index ix_retention_runs_started on retention_runs (started_at desc)
  `.execute(db);

  await sql`
    insert into permissions (code, description)
    values (${SUPPORT_READ}, 'Look up a student''s exam attempts and an attempt''s event timeline')
  `.execute(db);
  await sql`
    insert into role_permissions (role_code, permission_code) values
      ('ORGANIZATION_ADMIN', ${SUPPORT_READ}),
      ('PORTAL_ADMIN', ${SUPPORT_READ}),
      ('SCHOOL_ADMIN', ${SUPPORT_READ})
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from role_permissions where permission_code = ${SUPPORT_READ}`.execute(db);
  await sql`delete from permissions where code = ${SUPPORT_READ}`.execute(db);
  await sql`drop table retention_runs`.execute(db);
  await sql`drop index if exists ix_exam_attempts_student_started`.execute(db);
  await sql`drop index if exists ix_auth_sessions_user_revoked`.execute(db);
}
