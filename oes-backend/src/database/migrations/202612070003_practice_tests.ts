import { type Kysely, sql } from 'kysely';

import { organizationColumn, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Practice tests (student runner) and the configurable daily limit.
 *
 * - `practice_test_config`: one optional row per category: its daily-limit override and, when
 *   set, its own test shape (question count, seconds per question, duration) and proctoring.
 *   The organization-wide default limit stays the `practice.daily-limit` system setting.
 * - `practice_attempts` (migration 202612030004) gains the runner state. An attempt now counts
 *   toward the daily limit when it is CREATED (reserved), so the dashboard counts started
 *   attempts, not completed ones. Statuses add CREATED and EXPIRED.
 * - `practice_attempt_questions`: the questions drawn for an attempt, in order, with the
 *   student's answer and the server-side verdict. Practice attempts are separate from
 *   `exam_attempts`, so they can never reach rankings or published results.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('practice_test_config')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('category_id', 'uuid', (col) =>
      col.notNull().references('student_categories.id').onDelete('cascade'),
    )
    // null: no override of the default limit. 0: no practice tests for this category.
    .addColumn('daily_limit', 'integer')
    .addColumn('limit_enabled', 'boolean', (col) => col.notNull().defaultTo(true))
    // null: the built-in test shape (30 questions, 15 seconds each).
    .addColumn('total_questions', 'integer')
    .addColumn('time_per_question_seconds', 'integer')
    .addColumn('duration_seconds', 'integer')
    .addColumn('proctoring_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addUniqueConstraint('uq_practice_test_config_category', ['organization_id', 'category_id'])
    .addCheckConstraint(
      'ck_practice_test_config_limit',
      sql`daily_limit is null or daily_limit between 0 and 1000`,
    )
    .addCheckConstraint(
      'ck_practice_test_config_shape',
      sql`(total_questions is null or total_questions between 1 and 200)
        and (time_per_question_seconds is null or time_per_question_seconds between 5 and 600)
        and (duration_seconds is null or duration_seconds between 30 and 14400)`,
    )
    .execute();
  await withUpdatedAtTrigger(db, 'practice_test_config');

  await sql`alter table practice_attempts drop constraint ck_practice_attempts_status`.execute(db);
  await db.schema
    .alterTable('practice_attempts')
    .addColumn('category_id', 'uuid', (col) =>
      col.references('student_categories.id').onDelete('set null'),
    )
    .addColumn('test_type', 'varchar(20)', (col) => col.notNull().defaultTo('PRACTICE'))
    .addColumn('duration_seconds', 'integer')
    .addColumn('time_per_question_seconds', 'integer')
    .addColumn('proctoring_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('current_question_index', 'integer', (col) => col.notNull().defaultTo(0))
    // The server-side clock of the test: set by "begin"; the deadline is began_at + duration.
    .addColumn('began_at', 'timestamptz')
    .addColumn('expires_at', 'timestamptz')
    .addColumn('question_started_at', 'timestamptz')
    .addColumn('time_taken_seconds', 'integer')
    .addColumn('answered_count', 'integer')
    .addColumn('auto_submitted', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
  await sql`
    alter table practice_attempts add constraint ck_practice_attempts_status
      check (status in ('CREATED', 'IN_PROGRESS', 'COMPLETED', 'EXPIRED', 'ABANDONED'))
  `.execute(db);
  await sql`
    alter table practice_attempts add constraint ck_practice_attempts_runner
      check (current_question_index >= 0 and (time_taken_seconds is null or time_taken_seconds >= 0))
  `.execute(db);
  // Daily usage: a student's attempts started (created) on a day.
  await sql`
    create index ix_practice_attempts_student_started_at
      on practice_attempts (student_id, started_at desc) where status <> 'ABANDONED'
  `.execute(db);
  await sql`
    create index ix_practice_attempts_student_open
      on practice_attempts (student_id) where status in ('CREATED', 'IN_PROGRESS')
  `.execute(db);

  await db.schema
    .createTable('practice_attempt_questions')
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('practice_attempts.id').onDelete('cascade'),
    )
    .addColumn('question_order', 'integer', (col) => col.notNull())
    .addColumn('question_id', 'uuid', (col) =>
      col.notNull().references('questions.id').onDelete('restrict'),
    )
    // null until the student answers or skips.
    .addColumn('action', 'varchar(6)')
    .addColumn('selected_option_id', 'uuid', (col) =>
      col.references('question_options.id').onDelete('set null'),
    )
    .addColumn('answer_text', 'varchar(50)')
    .addColumn('is_correct', 'boolean')
    .addColumn('answered_at', 'timestamptz')
    .addColumn('time_taken_seconds', 'integer')
    .addPrimaryKeyConstraint('pk_practice_attempt_questions', ['attempt_id', 'question_order'])
    .addUniqueConstraint('uq_practice_attempt_questions_question', ['attempt_id', 'question_id'])
    .addCheckConstraint(
      'ck_practice_attempt_questions_action',
      sql`action is null or action in ('ANSWER', 'SKIP')`,
    )
    .addCheckConstraint('ck_practice_attempt_questions_order', sql`question_order >= 1`)
    .execute();
  await db.schema
    .createIndex('ix_practice_attempt_questions_question_id')
    .on('practice_attempt_questions')
    .column('question_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('practice_attempt_questions').execute();
  await sql`drop index if exists ix_practice_attempts_student_open`.execute(db);
  await sql`drop index if exists ix_practice_attempts_student_started_at`.execute(db);
  await sql`alter table practice_attempts drop constraint ck_practice_attempts_runner`.execute(db);
  await sql`alter table practice_attempts drop constraint ck_practice_attempts_status`.execute(db);
  await sql`update practice_attempts set status = 'ABANDONED' where status in ('CREATED', 'EXPIRED')`.execute(
    db,
  );
  await db.schema
    .alterTable('practice_attempts')
    .dropColumn('auto_submitted')
    .dropColumn('answered_count')
    .dropColumn('time_taken_seconds')
    .dropColumn('question_started_at')
    .dropColumn('expires_at')
    .dropColumn('began_at')
    .dropColumn('current_question_index')
    .dropColumn('proctoring_enabled')
    .dropColumn('time_per_question_seconds')
    .dropColumn('duration_seconds')
    .dropColumn('test_type')
    .dropColumn('category_id')
    .execute();
  await sql`
    alter table practice_attempts add constraint ck_practice_attempts_status
      check (status in ('IN_PROGRESS', 'COMPLETED', 'ABANDONED'))
  `.execute(db);
  await db.schema.dropTable('practice_test_config').execute();
}
