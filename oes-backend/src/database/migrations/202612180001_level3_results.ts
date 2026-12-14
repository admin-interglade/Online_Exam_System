import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Level 3 attendance, offline results, ranking, publication and certificates
 * (docs/level3-results-api.md).
 *
 * - `level3_attendance` (+ history): one row per (exam, student), created lazily from the active
 *   allocation; statuses PENDING | PRESENT | ABSENT | CANCELLED, methods QR_SCAN | MANUAL.
 * - `level3_result_config`: per exam, marks, qualifying percentage, entry window, tie-breaker,
 *   winners, leaderboard visibility, certificate rule and the finalize/publish stamps.
 * - `level3_results` (+ history): one row per (exam, student), versioned.
 * - `level3_result_imports`: the validated Excel rows held until the admin confirms.
 * - `level3_rankings`: the calculated ranking, replaced per calculation (`ranking_version`).
 * - `level3_certificates`: one per (exam, student), number from `level3_certificate_seq`.
 * - Permission `level3:correct` (Organization and Portal Admin), mirrored in the permission matrix.
 */
const PERMISSION = 'level3:correct';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table level3_attendance (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      allocation_id uuid not null references level3_allocations(id) on delete restrict,
      student_id uuid not null references student_profiles(user_id) on delete restrict,
      status text not null default 'PENDING',
      attendance_method text,
      check_in_time timestamptz,
      marked_by uuid references users(id) on delete set null,
      marked_at timestamptz,
      reason varchar(500),
      finalized_at timestamptz,
      finalized_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_level3_attendance_exam_student unique (exam_id, student_id),
      constraint ck_level3_attendance_status
        check (status in ('PENDING', 'PRESENT', 'ABSENT', 'CANCELLED')),
      constraint ck_level3_attendance_method
        check (attendance_method is null or attendance_method in ('QR_SCAN', 'MANUAL'))
    )`.execute(db);
  await sql`create index ix_level3_attendance_allocation on level3_attendance (allocation_id)`.execute(
    db,
  );
  await sql`create index ix_level3_attendance_exam_status on level3_attendance (exam_id, status)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'level3_attendance');

  await sql`
    create table level3_attendance_history (
      id uuid primary key default gen_random_uuid(),
      attendance_id uuid not null references level3_attendance(id) on delete cascade,
      previous_status text,
      new_status text not null,
      method text,
      reason varchar(500),
      correction boolean not null default false,
      changed_by uuid references users(id) on delete set null,
      changed_at timestamptz not null default now()
    )`.execute(db);
  await sql`create index ix_level3_attendance_history on level3_attendance_history (attendance_id, changed_at)`.execute(
    db,
  );

  await sql`
    create table level3_result_config (
      exam_id uuid primary key references exams(id) on delete restrict,
      organization_id uuid not null references organizations(id) on delete restrict,
      maximum_marks numeric(8, 2),
      qualifying_percentage numeric(5, 2),
      result_entry_opens_at timestamptz,
      result_entry_closes_at timestamptz,
      tie_breaker text not null default 'NONE',
      winner_count integer not null default 3,
      runner_up_count integer not null default 0,
      absent_policy text not null default 'EXCLUDE',
      pending_attendance_policy text not null default 'MARK_ABSENT',
      leaderboard_visibility text not null default 'STUDENTS',
      allow_partial_import boolean not null default false,
      certificate_types text not null default 'QUALIFIED',
      ranking_status text not null default 'NOT_CALCULATED',
      ranking_version integer not null default 0,
      ranking_calculated_at timestamptz,
      results_finalized_at timestamptz,
      results_finalized_by uuid references users(id) on delete set null,
      results_published_at timestamptz,
      results_published_by uuid references users(id) on delete set null,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_level3_result_config_marks
        check (maximum_marks is null or maximum_marks > 0),
      constraint ck_level3_result_config_percentage
        check (qualifying_percentage is null or qualifying_percentage between 0 and 100),
      constraint ck_level3_result_config_window
        check (result_entry_opens_at is null or result_entry_closes_at is null
               or result_entry_opens_at < result_entry_closes_at),
      constraint ck_level3_result_config_tie
        check (tie_breaker in ('NONE', 'LEVEL2_SCORE', 'LEVEL2_RANK')),
      constraint ck_level3_result_config_winners
        check (winner_count between 0 and 100 and runner_up_count between 0 and 100),
      constraint ck_level3_result_config_visibility
        check (leaderboard_visibility in ('NONE', 'STUDENTS', 'PUBLIC')),
      constraint ck_level3_result_config_certificates
        check (certificate_types in ('QUALIFIED', 'WINNERS_ONLY', 'ALL_PARTICIPANTS')),
      constraint ck_level3_result_config_pending
        check (pending_attendance_policy in ('MARK_ABSENT', 'BLOCK')),
      constraint ck_level3_result_config_ranking
        check (ranking_status in ('NOT_CALCULATED', 'CALCULATED', 'STALE'))
    )`.execute(db);
  await withUpdatedAtTrigger(db, 'level3_result_config');

  await sql`
    create table level3_result_imports (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      uploaded_by uuid references users(id) on delete set null,
      file_name varchar(200) not null,
      file_storage_key varchar(300),
      total_rows integer not null default 0,
      valid_rows integer not null default 0,
      invalid_rows integer not null default 0,
      status text not null,
      rows jsonb not null default '[]'::jsonb,
      errors jsonb not null default '[]'::jsonb,
      processed_count integer not null default 0,
      failed_count integer not null default 0,
      error_report_storage_key varchar(300),
      created_at timestamptz not null default now(),
      confirmed_at timestamptz,
      completed_at timestamptz,
      constraint ck_level3_imports_status
        check (status in ('VALIDATION_COMPLETED', 'VALIDATION_FAILED', 'PROCESSING', 'COMPLETED', 'FAILED'))
    )`.execute(db);
  await sql`create index ix_level3_imports_exam on level3_result_imports (exam_id, created_at desc)`.execute(
    db,
  );

  await sql`
    create table level3_results (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      student_id uuid not null references student_profiles(user_id) on delete restrict,
      allocation_id uuid references level3_allocations(id) on delete set null,
      maximum_marks numeric(8, 2) not null,
      score numeric(8, 2),
      percentage numeric(6, 2),
      result_status text not null,
      remarks varchar(500),
      source text not null default 'MANUAL',
      import_id uuid references level3_result_imports(id) on delete set null,
      version integer not null default 1,
      entered_by uuid references users(id) on delete set null,
      finalized_at timestamptz,
      published_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_level3_results_exam_student unique (exam_id, student_id),
      constraint ck_level3_results_status
        check (result_status in ('DRAFT', 'FINALIZED', 'PUBLISHED', 'ABSENT')),
      constraint ck_level3_results_source check (source in ('MANUAL', 'IMPORT', 'SYSTEM')),
      constraint ck_level3_results_score
        check ((result_status = 'ABSENT' and score is null)
               or (result_status <> 'ABSENT' and score is not null and score >= 0
                   and score <= maximum_marks))
    )`.execute(db);
  await sql`create index ix_level3_results_exam_status on level3_results (exam_id, result_status)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'level3_results');

  await sql`
    create table level3_result_history (
      id uuid primary key default gen_random_uuid(),
      result_id uuid not null references level3_results(id) on delete cascade,
      version integer not null,
      action text not null,
      previous_score numeric(8, 2),
      new_score numeric(8, 2),
      reason varchar(500),
      import_id uuid references level3_result_imports(id) on delete set null,
      changed_by uuid references users(id) on delete set null,
      changed_at timestamptz not null default now(),
      constraint ck_level3_result_history_action check (action in ('ENTERED', 'IMPORTED', 'CORRECTED'))
    )`.execute(db);
  await sql`create index ix_level3_result_history on level3_result_history (result_id, version)`.execute(
    db,
  );

  await sql`
    create table level3_rankings (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      student_id uuid not null references student_profiles(user_id) on delete restrict,
      result_id uuid not null references level3_results(id) on delete cascade,
      ranking_version integer not null,
      rank integer,
      category_rank integer,
      school_rank integer,
      winner_type text,
      result text not null,
      category_id uuid references student_categories(id) on delete set null,
      school_id uuid references schools(id) on delete set null,
      created_at timestamptz not null default now(),
      constraint uq_level3_rankings_exam_student unique (exam_id, student_id),
      constraint ck_level3_rankings_result check (result in ('QUALIFIED', 'NOT_QUALIFIED', 'ABSENT')),
      constraint ck_level3_rankings_winner
        check (winner_type is null or winner_type in ('FIRST', 'SECOND', 'THIRD', 'RUNNER_UP'))
    )`.execute(db);
  await sql`create index ix_level3_rankings_rank on level3_rankings (exam_id, rank)`.execute(db);

  await sql`create sequence level3_certificate_seq`.execute(db);
  await sql`
    create table level3_certificates (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      student_id uuid not null references student_profiles(user_id) on delete restrict,
      result_id uuid references level3_results(id) on delete set null,
      certificate_number varchar(40) not null unique,
      certificate_type text not null,
      rank integer,
      winner_type text,
      verification_token varchar(64) not null unique,
      issue_date date not null default current_date,
      status text not null default 'ISSUED',
      document_storage_key varchar(300),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_level3_certificates_exam_student unique (exam_id, student_id),
      constraint ck_level3_certificates_type
        check (certificate_type in ('WINNER', 'QUALIFIED', 'PARTICIPATION')),
      constraint ck_level3_certificates_status check (status in ('ISSUED', 'REVOKED'))
    )`.execute(db);
  await withUpdatedAtTrigger(db, 'level3_certificates');

  await sql`
    insert into permissions (code, description)
    values (${PERMISSION}, 'Correct finalized Level 3 attendance and results')`.execute(db);
  await sql`
    insert into role_permissions (role_code, permission_code)
    values ('ORGANIZATION_ADMIN', ${PERMISSION}), ('PORTAL_ADMIN', ${PERMISSION})`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from role_permissions where permission_code = ${PERMISSION}`.execute(db);
  await sql`delete from permissions where code = ${PERMISSION}`.execute(db);
  await sql`drop table level3_certificates`.execute(db);
  await sql`drop sequence level3_certificate_seq`.execute(db);
  await sql`drop table level3_rankings`.execute(db);
  await sql`drop table level3_result_history`.execute(db);
  await sql`drop table level3_results`.execute(db);
  await sql`drop table level3_result_imports`.execute(db);
  await sql`drop table level3_result_config`.execute(db);
  await sql`drop table level3_attendance_history`.execute(db);
  await sql`drop table level3_attendance`.execute(db);
}
