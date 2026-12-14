import { type Kysely, sql } from 'kysely';

/**
 * Exam evaluation (docs/exam-evaluation-api.md): asynchronous scoring of submitted attempts,
 * versioned evaluations, rankings, publication and re-evaluation.
 *
 * - `exams.answer_key_version`: bumped by a re-evaluation; part of the job idempotency key.
 * - `exam_template_versions.scoring_config`: precision, negative scores, multiple-choice strategy,
 *   section minimums, tie-breakers, next level, per-section overrides (null = defaults).
 * - `exam_evaluation_jobs`: the queue (unique per attempt and answer key version; FAILED is the
 *   dead-letter state).
 * - `exam_evaluations` (+ `_questions`, `_sections`): one immutable row per evaluation version;
 *   exactly one active COMPLETED evaluation per attempt.
 * - `exam_ranking_runs`, `exam_rankings`: overall / category / school rank and percentile.
 * - `exam_re_evaluations`, `exam_evaluation_audit`: who re-evaluated, why, old and new values
 *   (the audit table is append-only).
 * - Backfill: finished attempts that already have a `results` row get a COMPLETED evaluation
 *   version 1; finished attempts without one get a QUEUED job.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table exams add column answer_key_version integer not null default 1`.execute(db);
  await sql`
    alter table exams add constraint ck_exams_answer_key_version check (answer_key_version >= 1)
  `.execute(db);
  await sql`alter table exam_template_versions add column scoring_config jsonb`.execute(db);

  // --- re-evaluations (referenced by jobs) ---------------------------------------------------
  await sql`
    create table exam_re_evaluations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      exam_id uuid not null references exams (id) on delete restrict,
      answer_key_version integer not null,
      reason varchar(500) not null,
      scope text not null,
      question_ids uuid[],
      requested_by uuid references users (id) on delete set null,
      requested_at timestamptz not null default now(),
      attempts_queued integer not null default 0,
      status text not null default 'QUEUED',
      completed_count integer not null default 0,
      failed_count integer not null default 0,
      completed_at timestamptz,
      constraint uq_exam_re_evaluations_exam_version unique (exam_id, answer_key_version),
      constraint ck_exam_re_evaluations_scope check (scope in ('ALL_ATTEMPTS', 'AFFECTED_QUESTIONS')),
      constraint ck_exam_re_evaluations_status
        check (status in ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'))
    )
  `.execute(db);
  await sql`
    create index ix_exam_re_evaluations_exam on exam_re_evaluations (exam_id, requested_at desc)
  `.execute(db);

  // --- jobs ----------------------------------------------------------------------------------
  await sql`
    create table exam_evaluation_jobs (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      attempt_id uuid not null references exam_attempts (id) on delete restrict,
      exam_id uuid not null references exams (id) on delete restrict,
      answer_key_version integer not null,
      kind text not null default 'INITIAL',
      priority smallint not null default 100,
      status text not null default 'QUEUED',
      attempts integer not null default 0,
      max_attempts integer not null default 5,
      run_after timestamptz not null default now(),
      locked_at timestamptz,
      locked_by varchar(100),
      last_attempt_at timestamptz,
      last_error_code varchar(100),
      last_error_message varchar(500),
      re_evaluation_id uuid references exam_re_evaluations (id) on delete set null,
      created_at timestamptz not null default now(),
      completed_at timestamptz,
      constraint uq_exam_evaluation_jobs_attempt_key unique (attempt_id, answer_key_version),
      constraint ck_exam_evaluation_jobs_kind check (kind in ('INITIAL', 'RE_EVALUATION')),
      constraint ck_exam_evaluation_jobs_status
        check (status in ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'RETRYING', 'CANCELLED'))
    )
  `.execute(db);
  await sql`
    create index ix_exam_evaluation_jobs_claim on exam_evaluation_jobs (priority, run_after)
    where status in ('QUEUED', 'RETRYING')
  `.execute(db);
  await sql`
    create index ix_exam_evaluation_jobs_processing on exam_evaluation_jobs (locked_at)
    where status = 'PROCESSING'
  `.execute(db);
  await sql`create index ix_exam_evaluation_jobs_exam on exam_evaluation_jobs (exam_id, status)`.execute(
    db,
  );
  await sql`
    create index ix_exam_evaluation_jobs_re_evaluation on exam_evaluation_jobs (re_evaluation_id)
    where re_evaluation_id is not null
  `.execute(db);

  // --- evaluations ---------------------------------------------------------------------------
  await sql`
    create table exam_evaluations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      attempt_id uuid not null references exam_attempts (id) on delete restrict,
      exam_id uuid not null references exams (id) on delete restrict,
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      school_id uuid references schools (id) on delete restrict,
      category_id uuid,
      answer_key_version integer not null,
      evaluation_version integer not null,
      status text not null default 'COMPLETED',
      is_active boolean not null default true,
      maximum_marks numeric(10, 2) not null,
      score numeric(10, 2) not null,
      percentage numeric(7, 4) not null,
      correct_count integer not null default 0,
      incorrect_count integer not null default 0,
      unanswered_count integer not null default 0,
      attempted_count integer not null default 0,
      result text not null,
      qualification_status text not null,
      next_level_code varchar(50),
      warnings jsonb not null default '[]'::jsonb,
      config_snapshot jsonb not null default '{}'::jsonb,
      evaluated_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      constraint uq_exam_evaluations_attempt_key unique (attempt_id, answer_key_version),
      constraint uq_exam_evaluations_attempt_version unique (attempt_id, evaluation_version),
      constraint ck_exam_evaluations_status check (status in ('PROCESSING', 'COMPLETED', 'FAILED')),
      constraint ck_exam_evaluations_result check (result in ('PASS', 'FAIL')),
      constraint ck_exam_evaluations_qualification
        check (qualification_status in ('PENDING_RANKING', 'QUALIFIED', 'NOT_QUALIFIED')),
      constraint ck_exam_evaluations_marks check (maximum_marks >= 0 and percentage >= 0)
    )
  `.execute(db);
  await sql`
    create unique index uq_exam_evaluations_active on exam_evaluations (attempt_id)
    where is_active and status = 'COMPLETED'
  `.execute(db);
  await sql`create index ix_exam_evaluations_exam_active on exam_evaluations (exam_id, is_active)`.execute(
    db,
  );
  await sql`create index ix_exam_evaluations_student on exam_evaluations (student_id, exam_id)`.execute(
    db,
  );

  await sql`
    create table exam_evaluation_questions (
      evaluation_id uuid not null references exam_evaluations (id) on delete cascade,
      question_id uuid not null references questions (id) on delete restrict,
      position integer not null,
      section_position integer not null,
      question_type text not null,
      student_answer jsonb,
      correct_answer_reference jsonb,
      is_correct boolean,
      marks_awarded numeric(8, 2) not null default 0,
      negative_marks numeric(8, 2) not null default 0,
      final_marks numeric(8, 2) not null default 0,
      primary key (evaluation_id, question_id)
    )
  `.execute(db);
  await sql`
    create table exam_evaluation_sections (
      evaluation_id uuid not null references exam_evaluations (id) on delete cascade,
      section_position integer not null,
      section_name varchar(100) not null,
      maximum_marks numeric(10, 2) not null,
      score numeric(10, 2) not null,
      percentage numeric(7, 4) not null,
      total_questions integer not null default 0,
      attempted_count integer not null default 0,
      correct_count integer not null default 0,
      incorrect_count integer not null default 0,
      unanswered_count integer not null default 0,
      primary key (evaluation_id, section_position)
    )
  `.execute(db);

  // --- rankings ------------------------------------------------------------------------------
  await sql`
    create table exam_ranking_runs (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      exam_id uuid not null references exams (id) on delete restrict,
      status text not null default 'QUEUED',
      population integer not null default 0,
      percentile_method varchar(30) not null default 'LTE_SHARE',
      triggered_by text not null default 'SYSTEM',
      requested_by uuid references users (id) on delete set null,
      error varchar(500),
      queued_at timestamptz not null default now(),
      started_at timestamptz,
      completed_at timestamptz,
      constraint ck_exam_ranking_runs_status
        check (status in ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
      constraint ck_exam_ranking_runs_trigger check (triggered_by in ('SYSTEM', 'ADMIN'))
    )
  `.execute(db);
  await sql`
    create unique index uq_exam_ranking_runs_open on exam_ranking_runs (exam_id)
    where status in ('QUEUED', 'RUNNING')
  `.execute(db);
  await sql`create index ix_exam_ranking_runs_exam on exam_ranking_runs (exam_id, queued_at desc)`.execute(
    db,
  );

  await sql`
    create table exam_rankings (
      evaluation_id uuid primary key references exam_evaluations (id) on delete cascade,
      exam_id uuid not null references exams (id) on delete restrict,
      category_id uuid,
      school_id uuid,
      overall_rank integer not null,
      overall_total integer not null,
      category_rank integer,
      category_total integer,
      school_rank integer,
      school_total integer,
      percentile numeric(5, 2) not null,
      ranking_run_id uuid references exam_ranking_runs (id) on delete set null,
      computed_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index ix_exam_rankings_overall on exam_rankings (exam_id, overall_rank)`.execute(
    db,
  );
  await sql`create index ix_exam_rankings_category on exam_rankings (exam_id, category_id, category_rank)`.execute(
    db,
  );
  await sql`create index ix_exam_rankings_school on exam_rankings (exam_id, school_id, school_rank)`.execute(
    db,
  );

  // --- audit (append-only) -------------------------------------------------------------------
  await sql`
    create table exam_evaluation_audit (
      id uuid primary key default gen_random_uuid(),
      attempt_id uuid not null references exam_attempts (id) on delete restrict,
      exam_id uuid not null references exams (id) on delete restrict,
      re_evaluation_id uuid references exam_re_evaluations (id) on delete set null,
      old_evaluation_version integer not null,
      new_evaluation_version integer not null,
      old_score numeric(10, 2) not null,
      new_score numeric(10, 2) not null,
      old_result text not null,
      new_result text not null,
      old_qualification text,
      new_qualification text,
      answer_key_version integer not null,
      reason varchar(500) not null,
      performed_by uuid references users (id) on delete set null,
      performed_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index ix_exam_evaluation_audit_attempt on exam_evaluation_audit (attempt_id, performed_at)`.execute(
    db,
  );
  await sql`
    create function reject_exam_evaluation_audit_change() returns trigger as $$
    begin
      raise exception 'exam_evaluation_audit is append-only';
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger trg_exam_evaluation_audit_append_only
    before update or delete on exam_evaluation_audit
    for each row execute function reject_exam_evaluation_audit_change()
  `.execute(db);

  // --- backfill ------------------------------------------------------------------------------
  await sql`
    insert into exam_evaluations
      (organization_id, attempt_id, exam_id, student_id, school_id, category_id, answer_key_version,
       evaluation_version, status, is_active, maximum_marks, score, percentage, correct_count,
       incorrect_count, unanswered_count, attempted_count, result, qualification_status,
       evaluated_at)
    select r.organization_id, r.attempt_id, r.exam_id, r.student_id, r.school_id, sp.category_id, 1,
           1, 'COMPLETED', true, r.total_marks, r.marks_obtained, r.percentage, r.correct_count,
           r.incorrect_count, r.unanswered_count, r.correct_count + r.incorrect_count,
           case when r.outcome = 'PASS' then 'PASS' else 'FAIL' end,
           case when r.outcome <> 'PASS' then 'NOT_QUALIFIED'
                when coalesce(v.progression_type, 'NONE') = 'NONE' then 'QUALIFIED'
                else 'PENDING_RANKING' end,
           r.computed_at
    from results r
    join exam_attempts a on a.id = r.attempt_id
    join exams e on e.id = r.exam_id
    left join exam_template_versions v on v.id = e.template_version_id
    left join student_profiles sp on sp.user_id = r.student_id
    where r.outcome in ('PASS', 'FAIL')
  `.execute(db);
  await sql`
    insert into exam_evaluation_sections
      (evaluation_id, section_position, section_name, maximum_marks, score, percentage,
       total_questions, attempted_count, correct_count, incorrect_count, unanswered_count)
    select ev.id,
           row_number() over (partition by ev.id order by s.section),
           s.section, s.total_marks, s.marks_obtained,
           case when s.total_marks > 0 then least(100, s.marks_obtained / s.total_marks * 100) else 0 end,
           s.correct_count + s.incorrect_count + s.unanswered_count,
           s.correct_count + s.incorrect_count, s.correct_count, s.incorrect_count,
           s.unanswered_count
    from result_section_scores s
    join results r on r.id = s.result_id
    join exam_evaluations ev on ev.attempt_id = r.attempt_id and ev.evaluation_version = 1
  `.execute(db);
  await sql`
    insert into exam_evaluation_jobs (organization_id, attempt_id, exam_id, answer_key_version)
    select a.organization_id, a.id, a.exam_id, 1
    from exam_attempts a
    join exam_submissions s on s.attempt_id = a.id
    where a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')
      and exists (select 1 from exam_attempt_questions q where q.attempt_id = a.id)
      and not exists (select 1 from results r where r.attempt_id = a.id)
    on conflict (attempt_id, answer_key_version) do nothing
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists trg_exam_evaluation_audit_append_only on exam_evaluation_audit`.execute(
    db,
  );
  await sql`drop function if exists reject_exam_evaluation_audit_change()`.execute(db);
  await sql`drop table exam_evaluation_audit`.execute(db);
  await sql`drop table exam_rankings`.execute(db);
  await sql`drop table exam_ranking_runs`.execute(db);
  await sql`drop table exam_evaluation_sections`.execute(db);
  await sql`drop table exam_evaluation_questions`.execute(db);
  await sql`drop table exam_evaluations`.execute(db);
  await sql`drop table exam_evaluation_jobs`.execute(db);
  await sql`drop table exam_re_evaluations`.execute(db);
  await sql`alter table exam_template_versions drop column scoring_config`.execute(db);
  await sql`alter table exams drop constraint ck_exams_answer_key_version`.execute(db);
  await sql`alter table exams drop column answer_key_version`.execute(db);
}
