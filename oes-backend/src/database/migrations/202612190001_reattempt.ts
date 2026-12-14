import { type Kysely, sql } from 'kysely';

/**
 * Level 1 re-attempt eligibility, one-click re-registration and fresh questions
 * (docs/reattempt-api.md).
 *
 * - `exam_reattempt_rules`: versioned rules per level (and optionally per exam). A row is never
 *   updated in place (the current row is closed with `effective_to` and a new version inserted).
 * - `exam_reattempt_grants`: an administrator's approval for a student whose rule needs one.
 * - `student_question_exposures`: every question delivered to a student in an attempt (written
 *   when the attempt starts), backfilled from `exam_attempt_questions`.
 * - `exam_registrations`: `exam_level_id`, `attempt_number` (per student and level),
 *   `registration_type`, `reattempt_rule_id` and `idempotency_key`, backfilled. A trigger fills
 *   the level and the number for older code paths that insert a registration without them.
 * - `exam_attempts.question_selection`: how the questions of the attempt were selected.
 * - Permissions `reattempt-rules:read|manage` (administrators) and `reattempt:use` (students),
 *   mirrored in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  [
    'reattempt-rules:read',
    'View the Level 1 re-attempt rules and their versions',
    ['PORTAL_ADMIN', 'ORGANIZATION_ADMIN'],
  ],
  [
    'reattempt-rules:manage',
    'Change the Level 1 re-attempt rules and approve re-attempts',
    ['PORTAL_ADMIN'],
  ],
  ['reattempt:use', 'Check re-attempt eligibility and register for a re-attempt', ['STUDENT']],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- rules -------------------------------------------------------------------------------------
  await sql`
    create table exam_reattempt_rules (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      exam_level_id uuid not null references exam_levels (id) on delete restrict,
      exam_id uuid references exams (id) on delete restrict,
      version integer not null,
      max_attempts smallint not null,
      cooling_period_days smallint not null,
      minimum_gap_days smallint not null default 0,
      eligibility_cycle_mode text not null default 'NEXT_CYCLE',
      reattempt_fee numeric(12, 2) not null default 0,
      free_reattempt boolean not null default true,
      question_reuse_policy text not null default 'EXCLUDE_PREVIOUSLY_SEEN',
      reuse_fallback text not null default 'STRICT_EXCLUSION',
      limited_reuse_count integer not null default 0,
      auto_eligible_after_fail boolean not null default true,
      effective_from timestamptz not null default now(),
      effective_to timestamptz,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      constraint ck_exam_reattempt_rules_version check (version >= 1),
      constraint ck_exam_reattempt_rules_attempts check (max_attempts between 1 and 20),
      constraint ck_exam_reattempt_rules_cooling check (cooling_period_days between 0 and 365),
      constraint ck_exam_reattempt_rules_gap check (minimum_gap_days between 0 and 365),
      constraint ck_exam_reattempt_rules_mode
        check (eligibility_cycle_mode in ('NEXT_CYCLE', 'ANY_UPCOMING_CYCLE')),
      constraint ck_exam_reattempt_rules_fee check (reattempt_fee >= 0),
      constraint ck_exam_reattempt_rules_free check (not free_reattempt or reattempt_fee = 0),
      constraint ck_exam_reattempt_rules_policy
        check (question_reuse_policy in ('EXCLUDE_PREVIOUSLY_SEEN', 'ALLOW_REUSE')),
      constraint ck_exam_reattempt_rules_fallback
        check (reuse_fallback in ('STRICT_EXCLUSION', 'ALLOW_LIMITED_REUSE')),
      constraint ck_exam_reattempt_rules_reuse check (
        (reuse_fallback = 'STRICT_EXCLUSION' and limited_reuse_count = 0)
        or (reuse_fallback = 'ALLOW_LIMITED_REUSE' and limited_reuse_count > 0
            and question_reuse_policy = 'EXCLUDE_PREVIOUSLY_SEEN')
      ),
      constraint ck_exam_reattempt_rules_period
        check (effective_to is null or effective_to >= effective_from)
    )
  `.execute(db);
  await sql`
    create unique index uq_exam_reattempt_rules_version
      on exam_reattempt_rules (
        organization_id, exam_level_id, coalesce(exam_id, '00000000-0000-0000-0000-000000000000'::uuid), version)
  `.execute(db);
  await sql`
    create unique index uq_exam_reattempt_rules_active
      on exam_reattempt_rules (
        organization_id, exam_level_id, coalesce(exam_id, '00000000-0000-0000-0000-000000000000'::uuid))
      where effective_to is null
  `.execute(db);

  // --- grants ------------------------------------------------------------------------------------
  await sql`
    create table exam_reattempt_grants (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      exam_level_id uuid not null references exam_levels (id) on delete restrict,
      granted_by uuid references users (id) on delete set null,
      granted_at timestamptz not null default now(),
      reason varchar(500),
      revoked_at timestamptz,
      revoked_by uuid references users (id) on delete set null,
      revoke_reason varchar(500)
    )
  `.execute(db);
  await sql`
    create unique index uq_exam_reattempt_grants_active
      on exam_reattempt_grants (student_id, exam_level_id) where revoked_at is null
  `.execute(db);

  // --- exposures ---------------------------------------------------------------------------------
  await sql`
    create table student_question_exposures (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      exam_id uuid not null references exams (id) on delete restrict,
      attempt_id uuid not null references exam_attempts (id) on delete cascade,
      question_id uuid not null references questions (id) on delete restrict,
      section_id uuid references exam_template_sections (id) on delete set null,
      section_name varchar(100),
      exam_level_id uuid not null references exam_levels (id) on delete restrict,
      exposure_number smallint not null,
      exposed_at timestamptz not null default now(),
      constraint uq_student_question_exposures unique (student_id, attempt_id, question_id),
      constraint ck_student_question_exposures_number check (exposure_number >= 1)
    )
  `.execute(db);
  await sql`
    create index ix_student_question_exposures_student_level
      on student_question_exposures (student_id, exam_level_id, question_id)
  `.execute(db);
  await sql`
    create index ix_student_question_exposures_attempt on student_question_exposures (attempt_id)
  `.execute(db);
  // Every question an attempt was composed of was delivered to the student when it started.
  await sql`
    insert into student_question_exposures
      (organization_id, student_id, exam_id, attempt_id, question_id, section_name,
       exam_level_id, exposure_number, exposed_at)
    select a.organization_id, a.student_id, a.exam_id, a.id, aq.question_id, aq.section_name,
           e.exam_level_id,
           dense_rank() over (
             partition by a.student_id, e.exam_level_id order by a.started_at, a.id)::smallint,
           a.started_at
    from exam_attempt_questions aq
    join exam_attempts a on a.id = aq.attempt_id
    join exams e on e.id = a.exam_id
    on conflict do nothing
  `.execute(db);

  // --- registrations -----------------------------------------------------------------------------
  await sql`
    alter table exam_registrations
      add column exam_level_id uuid references exam_levels (id) on delete restrict,
      add column attempt_number smallint,
      add column registration_type text not null default 'INITIAL',
      add column reattempt_rule_id uuid references exam_reattempt_rules (id) on delete restrict,
      add column idempotency_key varchar(100)
  `.execute(db);
  await sql`
    update exam_registrations r set exam_level_id = e.exam_level_id
    from exams e where e.id = r.exam_id
  `.execute(db);
  await sql`
    update exam_registrations r set attempt_number = n.attempt_number
    from (
      select id, row_number() over (
        partition by student_id, exam_level_id order by created_at, id)::smallint as attempt_number
      from exam_registrations
    ) n
    where n.id = r.id
  `.execute(db);
  await sql`
    alter table exam_registrations
      alter column exam_level_id set not null,
      alter column attempt_number set not null,
      add constraint ck_exam_registrations_type
        check (registration_type in ('INITIAL', 'REATTEMPT')),
      add constraint ck_exam_registrations_attempt_number check (attempt_number >= 1),
      add constraint uq_exam_registrations_student_idempotency
        unique (student_id, idempotency_key)
  `.execute(db);
  await sql`
    create unique index uq_exam_registrations_attempt_number
      on exam_registrations (student_id, exam_level_id, attempt_number)
      where status <> 'CANCELLED'
  `.execute(db);
  await sql`
    create index ix_exam_registrations_student_level
      on exam_registrations (student_id, exam_level_id)
  `.execute(db);
  // Older code paths (enrolment, level eligibility) insert registrations without the new
  // columns: the level comes from the exam and the number follows the student's active ones.
  await sql`
    create function exam_registrations_defaults() returns trigger language plpgsql as $$
    begin
      if new.exam_level_id is null then
        select exam_level_id into new.exam_level_id from exams where id = new.exam_id;
      end if;
      if new.attempt_number is null then
        select coalesce(max(attempt_number), 0) + 1 into new.attempt_number
        from exam_registrations
        where student_id = new.student_id and exam_level_id = new.exam_level_id
          and status <> 'CANCELLED';
      end if;
      return new;
    end
    $$
  `.execute(db);
  await sql`
    create trigger trg_exam_registrations_defaults before insert on exam_registrations
    for each row execute function exam_registrations_defaults()
  `.execute(db);

  // --- attempts ----------------------------------------------------------------------------------
  await sql`alter table exam_attempts add column question_selection jsonb`.execute(db);

  // --- permissions -------------------------------------------------------------------------------
  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from role_permissions where permission_code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await sql`alter table exam_attempts drop column question_selection`.execute(db);
  await sql`drop trigger trg_exam_registrations_defaults on exam_registrations`.execute(db);
  await sql`drop function exam_registrations_defaults()`.execute(db);
  await sql`
    alter table exam_registrations
      drop constraint uq_exam_registrations_student_idempotency,
      drop constraint ck_exam_registrations_attempt_number,
      drop constraint ck_exam_registrations_type
  `.execute(db);
  await sql`drop index uq_exam_registrations_attempt_number`.execute(db);
  await sql`drop index ix_exam_registrations_student_level`.execute(db);
  await sql`
    alter table exam_registrations
      drop column idempotency_key,
      drop column reattempt_rule_id,
      drop column registration_type,
      drop column attempt_number,
      drop column exam_level_id
  `.execute(db);
  await db.schema.dropTable('student_question_exposures').execute();
  await db.schema.dropTable('exam_reattempt_grants').execute();
  await db.schema.dropTable('exam_reattempt_rules').execute();
}
