import { type Kysely, sql } from 'kysely';

import { auditColumns, organizationColumn, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Exam catalogue (data model epic): Category → Exam → Questions.
 *
 * - `exam_levels`: ordered levels (e.g. Level 1, Level 2, Final), per organization, so new levels
 *   are rows, not schema changes.
 * - `exams`: one exam for one student category at one level, with its schedule, fee, marks and
 *   proctoring switches. `settings` (JSONB) holds per-exam options added later without a
 *   migration; validate it in the exams module.
 * - `questions` + `question_options`: a reusable question bank. A question can serve many exams.
 * - `exam_questions`: which questions an exam uses, in which order, for how many marks
 *   (marks can differ from the bank default).
 *
 * Also adds audit fields to `student_categories` and `users`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- audit fields on existing admin-managed tables ---------------------------------------
  await db.schema
    .alterTable('student_categories')
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .execute();
  // Who provisioned an admin account (null for self-registered students).
  await db.schema
    .alterTable('users')
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .execute();

  // --- exam_levels ------------------------------------------------------------------------
  await db.schema
    .createTable('exam_levels')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('code', 'varchar(50)', (col) => col.notNull())
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .addColumn('sequence', 'smallint', (col) => col.notNull())
    .addColumn('description', 'varchar(500)')
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .$call(auditColumns)
    .addUniqueConstraint('uq_exam_levels_organization_code', ['organization_id', 'code'])
    .addUniqueConstraint('uq_exam_levels_organization_sequence', ['organization_id', 'sequence'])
    .addCheckConstraint('ck_exam_levels_sequence', sql`sequence >= 1`)
    .execute();
  await withUpdatedAtTrigger(db, 'exam_levels');

  // --- exams --------------------------------------------------------------------------------
  await db.schema
    .createTable('exams')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('category_id', 'uuid', (col) =>
      col.notNull().references('student_categories.id').onDelete('restrict'),
    )
    .addColumn('exam_level_id', 'uuid', (col) =>
      col.notNull().references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('code', 'varchar(50)', (col) => col.notNull())
    .addColumn('title', 'varchar(200)', (col) => col.notNull())
    .addColumn('description', 'text')
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('DRAFT'))
    .addColumn('registration_opens_at', 'timestamptz')
    .addColumn('registration_closes_at', 'timestamptz')
    .addColumn('starts_at', 'timestamptz')
    .addColumn('ends_at', 'timestamptz')
    .addColumn('duration_minutes', 'integer', (col) => col.notNull())
    .addColumn('total_marks', 'numeric(8, 2)', (col) => col.notNull())
    .addColumn('pass_marks', 'numeric(8, 2)')
    .addColumn('fee_amount', 'numeric(12, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('currency', 'char(3)', (col) => col.notNull().defaultTo('INR'))
    .addColumn('max_attempts', 'smallint', (col) => col.notNull().defaultTo(1))
    .addColumn('shuffle_questions', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('shuffle_options', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('proctoring_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('snapshot_interval_seconds', 'integer')
    .addColumn('settings', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('published_at', 'timestamptz')
    .addColumn('published_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .$call(auditColumns)
    .addUniqueConstraint('uq_exams_organization_code', ['organization_id', 'code'])
    .addCheckConstraint(
      'ck_exams_status',
      sql`status in ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'CLOSED', 'ARCHIVED')`,
    )
    .addCheckConstraint('ck_exams_duration', sql`duration_minutes between 1 and 1440`)
    .addCheckConstraint(
      'ck_exams_marks',
      sql`total_marks > 0 and (pass_marks is null or pass_marks between 0 and total_marks)`,
    )
    .addCheckConstraint('ck_exams_fee', sql`fee_amount >= 0`)
    .addCheckConstraint('ck_exams_currency', sql`currency ~ '^[A-Z]{3}$'`)
    .addCheckConstraint('ck_exams_max_attempts', sql`max_attempts between 1 and 20`)
    .addCheckConstraint(
      'ck_exams_window',
      sql`ends_at is null or starts_at is null or ends_at > starts_at`,
    )
    .addCheckConstraint(
      'ck_exams_registration_window',
      sql`registration_closes_at is null or registration_opens_at is null
        or registration_closes_at > registration_opens_at`,
    )
    .addCheckConstraint(
      'ck_exams_snapshot_interval',
      sql`snapshot_interval_seconds is null or snapshot_interval_seconds between 5 and 3600`,
    )
    .addCheckConstraint(
      'ck_exams_published',
      sql`status not in ('PUBLISHED', 'CLOSED') or published_at is not null`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exams_organization_status_starts_at')
    .on('exams')
    .columns(['organization_id', 'status', 'starts_at'])
    .execute();
  await db.schema.createIndex('ix_exams_category_id').on('exams').column('category_id').execute();
  await db.schema
    .createIndex('ix_exams_exam_level_id')
    .on('exams')
    .column('exam_level_id')
    .execute();
  await withUpdatedAtTrigger(db, 'exams');

  // --- questions ----------------------------------------------------------------------------
  await db.schema
    .createTable('questions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    // Optional classification for the bank; the exam decides where a question is used.
    .addColumn('category_id', 'uuid', (col) =>
      col.references('student_categories.id').onDelete('restrict'),
    )
    .addColumn('exam_level_id', 'uuid', (col) =>
      col.references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('stem', 'text', (col) => col.notNull())
    .addColumn('explanation', 'text')
    .addColumn('difficulty', 'text', (col) => col.notNull().defaultTo('MEDIUM'))
    .addColumn('subject', 'varchar(100)')
    .addColumn('topic', 'varchar(100)')
    .addColumn('default_marks', 'numeric(6, 2)', (col) => col.notNull().defaultTo(1))
    .addColumn('negative_marks', 'numeric(6, 2)', (col) => col.notNull().defaultTo(0))
    // Accepted answers for NUMERIC / SHORT_TEXT questions, e.g. {"value": 42, "tolerance": 0.5}.
    .addColumn('answer_key', 'jsonb')
    .addColumn('media_storage_key', 'varchar(512)')
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('metadata', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .$call(auditColumns)
    .addCheckConstraint(
      'ck_questions_type',
      sql`type in ('SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE', 'NUMERIC', 'SHORT_TEXT')`,
    )
    .addCheckConstraint('ck_questions_difficulty', sql`difficulty in ('EASY', 'MEDIUM', 'HARD')`)
    .addCheckConstraint('ck_questions_marks', sql`default_marks > 0 and negative_marks >= 0`)
    .addCheckConstraint('ck_questions_stem_not_blank', sql`btrim(stem) <> ''`)
    .addCheckConstraint('ck_questions_version', sql`version >= 1`)
    .execute();
  await db.schema
    .createIndex('ix_questions_organization_category_level')
    .on('questions')
    .columns(['organization_id', 'category_id', 'exam_level_id', 'is_active'])
    .execute();
  await withUpdatedAtTrigger(db, 'questions');

  await db.schema
    .createTable('question_options')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('question_id', 'uuid', (col) =>
      col.notNull().references('questions.id').onDelete('cascade'),
    )
    .addColumn('position', 'smallint', (col) => col.notNull())
    .addColumn('label', 'text', (col) => col.notNull())
    .addColumn('is_correct', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('media_storage_key', 'varchar(512)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_question_options_question_position', ['question_id', 'position'])
    .addCheckConstraint('ck_question_options_position', sql`position between 1 and 26`)
    .execute();
  await withUpdatedAtTrigger(db, 'question_options');

  // --- exam_questions -----------------------------------------------------------------------
  await db.schema
    .createTable('exam_questions')
    .addColumn('exam_id', 'uuid', (col) => col.notNull().references('exams.id').onDelete('cascade'))
    // A question used by an exam cannot be deleted; deactivate it instead.
    .addColumn('question_id', 'uuid', (col) =>
      col.notNull().references('questions.id').onDelete('restrict'),
    )
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('section', 'varchar(100)')
    .addColumn('marks', 'numeric(6, 2)', (col) => col.notNull())
    .addColumn('negative_marks', 'numeric(6, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_exam_questions', ['exam_id', 'question_id'])
    .addUniqueConstraint('uq_exam_questions_exam_position', ['exam_id', 'position'])
    .addCheckConstraint('ck_exam_questions_position', sql`position >= 1`)
    .addCheckConstraint('ck_exam_questions_marks', sql`marks > 0 and negative_marks >= 0`)
    .execute();
  await db.schema
    .createIndex('ix_exam_questions_question_id')
    .on('exam_questions')
    .column('question_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('exam_questions').execute();
  await db.schema.dropTable('question_options').execute();
  await db.schema.dropTable('questions').execute();
  await db.schema.dropTable('exams').execute();
  await db.schema.dropTable('exam_levels').execute();
  await db.schema.alterTable('users').dropColumn('created_by').execute();
  await db.schema
    .alterTable('student_categories')
    .dropColumn('created_by')
    .dropColumn('updated_by')
    .execute();
}
