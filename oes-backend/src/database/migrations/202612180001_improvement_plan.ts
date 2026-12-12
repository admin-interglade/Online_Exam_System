import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Personalised improvement plan after Level 1 (docs/improvement-plan-api.md).
 *
 * - `student_improvement_plans`: one plan per (student, source attempt) (the idempotency
 *   guarantee), versioned per student and level, with the configuration it was generated under
 *   (`config_snapshot`), the notification state (`notified_at`, `milestone_notified`) and the
 *   refresh state (`last_refreshed_at`, `revision`, `refresh_progress_count`,
 *   `refresh_completed_materials`). At most one ACTIVE plan per student and level.
 * - `student_improvement_topics`: the topics to strengthen (a section, or a topic inside it).
 *   Names are stored as the result gave them; `section_id` / `topic_id` are set only when they
 *   match the study material taxonomy by name.
 * - `improvement_plan_materials`: recommended study materials (unique per plan and material;
 *   a replaced recommendation keeps its row).
 * - `improvement_plan_practice_tests`: plan-scoped practice tests; its id is the
 *   `practiceTestId` of the API. `practice_attempts.improvement_test_id` links an attempt to one.
 * - `student_material_activity`: what the student did with a recommended material.
 * - `student_practice_progress`: practice progress computed from evaluated attempts.
 * - `student_improvement_plan_snapshots`: the plan's topics and recommendations at each revision.
 *
 * Also: the `IMPROVEMENT_PLAN` notification category and the `improvement-plan:view` permission
 * for students (mirrored in `src/modules/auth/permission-matrix.ts`).
 */
const PERMISSIONS = [
  ['improvement-plan:view', 'View own improvement plan, recommendations and progress', ['STUDENT']],
] as const;

const OLD_CATEGORIES = sql`('PAYMENT', 'EXAM_SCHEDULE', 'RESULT', 'STUDY_MATERIAL', 'REATTEMPT_REMINDER', 'ANNOUNCEMENT', 'EXAM_REMINDER')`;
const NEW_CATEGORIES = sql`('PAYMENT', 'EXAM_SCHEDULE', 'RESULT', 'STUDY_MATERIAL', 'REATTEMPT_REMINDER', 'ANNOUNCEMENT', 'EXAM_REMINDER', 'IMPROVEMENT_PLAN')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- plans -------------------------------------------------------------------------------------
  await sql`
    create table student_improvement_plans (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      source_attempt_id uuid not null references exam_attempts (id) on delete restrict,
      source_exam_id uuid not null references exams (id) on delete restrict,
      exam_level_id uuid not null references exam_levels (id) on delete restrict,
      plan_version integer not null,
      status text not null default 'ACTIVE',
      overall_score numeric(7, 2) not null,
      target_score numeric(5, 2) not null,
      strengths jsonb not null default '[]'::jsonb,
      config_snapshot jsonb not null,
      source_published_at timestamptz,
      note varchar(300),
      generated_at timestamptz not null default now(),
      last_refreshed_at timestamptz,
      revision integer not null default 1,
      refresh_progress_count integer not null default 0,
      refresh_completed_materials integer not null default 0,
      notified_at timestamptz,
      milestone_notified smallint not null default 0,
      completed_at timestamptz,
      superseded_at timestamptz,
      cancelled_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_student_improvement_plans_attempt unique (student_id, source_attempt_id),
      constraint uq_student_improvement_plans_version
        unique (student_id, exam_level_id, plan_version),
      constraint ck_student_improvement_plans_status
        check (status in ('ACTIVE', 'COMPLETED', 'SUPERSEDED', 'CANCELLED')),
      constraint ck_student_improvement_plans_version check (plan_version >= 1),
      constraint ck_student_improvement_plans_milestone
        check (milestone_notified in (0, 50, 100))
    )
  `.execute(db);
  await sql`
    create unique index uq_student_improvement_plans_active
      on student_improvement_plans (student_id, exam_level_id) where status = 'ACTIVE'
  `.execute(db);
  await sql`
    create index ix_student_improvement_plans_student
      on student_improvement_plans (student_id, generated_at desc)
  `.execute(db);
  await sql`
    create index ix_student_improvement_plans_source_attempt
      on student_improvement_plans (source_attempt_id)
  `.execute(db);
  await sql`
    create index ix_student_improvement_plans_unnotified
      on student_improvement_plans (generated_at) where notified_at is null and status = 'ACTIVE'
  `.execute(db);
  await sql`
    create index ix_student_improvement_plans_org_status
      on student_improvement_plans (organization_id, status)
  `.execute(db);
  await withUpdatedAtTrigger(db, 'student_improvement_plans');

  // --- topics ------------------------------------------------------------------------------------
  await sql`
    create table student_improvement_topics (
      id uuid primary key default gen_random_uuid(),
      plan_id uuid not null references student_improvement_plans (id) on delete cascade,
      source_key varchar(250) not null,
      section_id uuid references study_material_sections (id) on delete set null,
      topic_id uuid references study_material_topics (id) on delete set null,
      section_name varchar(100) not null,
      topic_name varchar(100) not null,
      is_section_level boolean not null default false,
      previous_score numeric(5, 2) not null,
      current_score numeric(5, 2),
      priority text not null,
      status text not null default 'IN_PROGRESS',
      sort_order integer not null default 0,
      achieved_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_student_improvement_topics_key unique (plan_id, source_key),
      constraint ck_student_improvement_topics_priority check (priority in ('HIGH', 'MEDIUM')),
      constraint ck_student_improvement_topics_status check (status in ('IN_PROGRESS', 'ACHIEVED')),
      constraint ck_student_improvement_topics_scores
        check (previous_score between 0 and 100 and (current_score is null or current_score between 0 and 100))
    )
  `.execute(db);
  await sql`
    create index ix_student_improvement_topics_plan
      on student_improvement_topics (plan_id, sort_order)
  `.execute(db);
  await withUpdatedAtTrigger(db, 'student_improvement_topics');

  // --- recommended materials ---------------------------------------------------------------------
  await sql`
    create table improvement_plan_materials (
      id uuid primary key default gen_random_uuid(),
      plan_id uuid not null references student_improvement_plans (id) on delete cascade,
      topic_row_id uuid not null references student_improvement_topics (id) on delete cascade,
      material_id uuid not null references study_materials (id) on delete restrict,
      recommendation_priority integer not null,
      recommendation_reason varchar(300) not null,
      status text not null default 'RECOMMENDED',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_improvement_plan_materials_material unique (plan_id, material_id),
      constraint ck_improvement_plan_materials_status
        check (status in ('RECOMMENDED', 'STARTED', 'COMPLETED', 'REPLACED')),
      constraint ck_improvement_plan_materials_priority check (recommendation_priority >= 1)
    )
  `.execute(db);
  await sql`
    create index ix_improvement_plan_materials_topic
      on improvement_plan_materials (plan_id, topic_row_id, status)
  `.execute(db);
  await sql`
    create index ix_improvement_plan_materials_material on improvement_plan_materials (material_id)
  `.execute(db);
  await withUpdatedAtTrigger(db, 'improvement_plan_materials');

  // --- plan practice tests -----------------------------------------------------------------------
  await sql`
    create table improvement_plan_practice_tests (
      id uuid primary key default gen_random_uuid(),
      plan_id uuid not null references student_improvement_plans (id) on delete cascade,
      topic_row_id uuid not null references student_improvement_topics (id) on delete cascade,
      title varchar(200) not null,
      difficulty text not null,
      scope text not null,
      pool_filter jsonb not null default '{}'::jsonb,
      question_count integer not null,
      duration_minutes integer not null,
      recommendation_priority integer not null,
      status text not null default 'RECOMMENDED',
      completed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_improvement_plan_practice_tests_topic
        unique (plan_id, topic_row_id, difficulty),
      constraint ck_improvement_plan_practice_tests_difficulty
        check (difficulty in ('EASY', 'MEDIUM', 'HARD')),
      constraint ck_improvement_plan_practice_tests_scope
        check (scope in ('TOPIC', 'SECTION', 'CATEGORY')),
      constraint ck_improvement_plan_practice_tests_status
        check (status in ('RECOMMENDED', 'IN_PROGRESS', 'COMPLETED')),
      constraint ck_improvement_plan_practice_tests_size
        check (question_count >= 1 and duration_minutes >= 1)
    )
  `.execute(db);
  await sql`
    create index ix_improvement_plan_practice_tests_plan
      on improvement_plan_practice_tests (plan_id, recommendation_priority)
  `.execute(db);
  await withUpdatedAtTrigger(db, 'improvement_plan_practice_tests');

  await sql`
    alter table practice_attempts
      add column improvement_test_id uuid
        references improvement_plan_practice_tests (id) on delete set null
  `.execute(db);
  await sql`
    create index ix_practice_attempts_improvement_test
      on practice_attempts (improvement_test_id, student_id) where improvement_test_id is not null
  `.execute(db);

  // --- material activity -------------------------------------------------------------------------
  await sql`
    create table student_material_activity (
      id uuid primary key default gen_random_uuid(),
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      material_id uuid not null references study_materials (id) on delete restrict,
      plan_id uuid not null references student_improvement_plans (id) on delete cascade,
      activity_type text not null,
      progress_percentage smallint not null default 0,
      opened_at timestamptz,
      started_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_student_material_activity unique (student_id, material_id, plan_id),
      constraint ck_student_material_activity_type
        check (activity_type in ('OPENED', 'STARTED', 'PROGRESS', 'COMPLETED')),
      constraint ck_student_material_activity_progress
        check (progress_percentage between 0 and 100)
    )
  `.execute(db);
  await sql`create index ix_student_material_activity_plan on student_material_activity (plan_id)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'student_material_activity');

  // --- practice progress -------------------------------------------------------------------------
  await sql`
    create table student_practice_progress (
      id uuid primary key default gen_random_uuid(),
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      practice_test_id uuid not null references improvement_plan_practice_tests (id) on delete cascade,
      attempt_id uuid not null references practice_attempts (id) on delete cascade,
      plan_id uuid not null references student_improvement_plans (id) on delete cascade,
      topic_row_id uuid not null references student_improvement_topics (id) on delete cascade,
      score numeric(8, 2) not null,
      percentage numeric(5, 2) not null,
      completed_at timestamptz not null,
      created_at timestamptz not null default now(),
      constraint uq_student_practice_progress_attempt unique (attempt_id),
      constraint ck_student_practice_progress_percentage check (percentage between 0 and 100)
    )
  `.execute(db);
  await sql`
    create index ix_student_practice_progress_plan
      on student_practice_progress (plan_id, completed_at)
  `.execute(db);
  await sql`
    create index ix_student_practice_progress_student
      on student_practice_progress (student_id, completed_at)
  `.execute(db);

  // --- snapshots ---------------------------------------------------------------------------------
  await sql`
    create table student_improvement_plan_snapshots (
      id uuid primary key default gen_random_uuid(),
      plan_id uuid not null references student_improvement_plans (id) on delete cascade,
      revision integer not null,
      payload jsonb not null,
      created_at timestamptz not null default now(),
      constraint uq_student_improvement_plan_snapshots unique (plan_id, revision)
    )
  `.execute(db);

  // --- notification category and permission ------------------------------------------------------
  await sql`alter table notifications drop constraint ck_notifications_category`.execute(db);
  await sql`
    alter table notifications add constraint ck_notifications_category
      check (category in ${NEW_CATEGORIES})
  `.execute(db);

  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await sql`delete from notifications where category = 'IMPROVEMENT_PLAN'`.execute(db);
  await sql`alter table notifications drop constraint ck_notifications_category`.execute(db);
  await sql`
    alter table notifications add constraint ck_notifications_category
      check (category in ${OLD_CATEGORIES})
  `.execute(db);
  await db.schema.dropTable('student_improvement_plan_snapshots').execute();
  await db.schema.dropTable('student_practice_progress').execute();
  await db.schema.dropTable('student_material_activity').execute();
  await sql`drop index if exists ix_practice_attempts_improvement_test`.execute(db);
  await sql`alter table practice_attempts drop column improvement_test_id`.execute(db);
  await db.schema.dropTable('improvement_plan_practice_tests').execute();
  await db.schema.dropTable('improvement_plan_materials').execute();
  await db.schema.dropTable('student_improvement_topics').execute();
  await db.schema.dropTable('student_improvement_plans').execute();
}
