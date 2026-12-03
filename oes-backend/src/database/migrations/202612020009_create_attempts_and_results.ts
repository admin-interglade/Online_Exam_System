import { type Kysely, sql } from 'kysely';

import {
  auditColumns,
  organizationColumn,
  timestamps,
  withUpdatedAtTrigger,
} from '../migration-helpers.js';

/**
 * Taking an exam (data model epic): Exam → Registration → Attempt → Answers → Result.
 *
 * - `exam_registrations`: a student enrolled for an exam. Exam-fee payments point here.
 * - `exam_attempts`: one sitting. At most one IN_PROGRESS attempt per student and exam.
 * - `attempt_answers`: one row per question answered in an attempt (upserted while answering).
 * - `results` (one per scored attempt) and `result_section_scores` (performance per section).
 *
 * `student_id` is `student_profiles.user_id`. `organization_id` and `school_id` are copied from
 * the student when the row is created, so organization- and school-scoped queries need no
 * joins and stay correct if the student later changes school.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- exam_registrations --------------------------------------------------------------------
  await db.schema
    .createTable('exam_registrations')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('PENDING_PAYMENT'))
    .addColumn('confirmed_at', 'timestamptz')
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('cancel_reason', 'varchar(200)')
    .$call(timestamps)
    .addUniqueConstraint('uq_exam_registrations_exam_student', ['exam_id', 'student_id'])
    .addCheckConstraint(
      'ck_exam_registrations_status',
      sql`status in ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED')`,
    )
    .addCheckConstraint(
      'ck_exam_registrations_confirmed',
      sql`status <> 'CONFIRMED' or confirmed_at is not null`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_registrations_student_id')
    .on('exam_registrations')
    .columns(['student_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_exam_registrations_exam_status')
    .on('exam_registrations')
    .columns(['exam_id', 'status'])
    .execute();
  await db.schema
    .createIndex('ix_exam_registrations_organization_school')
    .on('exam_registrations')
    .columns(['organization_id', 'school_id'])
    .execute();
  await withUpdatedAtTrigger(db, 'exam_registrations');

  // --- exam_attempts ---------------------------------------------------------------------------
  await db.schema
    .createTable('exam_attempts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('registration_id', 'uuid', (col) =>
      col.notNull().references('exam_registrations.id').onDelete('restrict'),
    )
    .addColumn('attempt_number', 'smallint', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('IN_PROGRESS'))
    .addColumn('started_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    // Hard deadline: started_at + duration, capped by the exam window.
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('submitted_at', 'timestamptz')
    // Question order shown to this student (when the exam shuffles).
    .addColumn('question_order', sql`uuid[]`)
    .addColumn('ip', 'varchar(64)')
    .addColumn('user_agent', 'varchar(512)')
    .addColumn('disqualified_reason', 'varchar(500)')
    .$call(timestamps)
    .addUniqueConstraint('uq_exam_attempts_exam_student_number', [
      'exam_id',
      'student_id',
      'attempt_number',
    ])
    .addCheckConstraint(
      'ck_exam_attempts_status',
      sql`status in ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'ABANDONED', 'DISQUALIFIED')`,
    )
    .addCheckConstraint('ck_exam_attempts_number', sql`attempt_number >= 1`)
    .addCheckConstraint('ck_exam_attempts_expiry', sql`expires_at > started_at`)
    .addCheckConstraint(
      'ck_exam_attempts_submitted',
      sql`status not in ('SUBMITTED', 'AUTO_SUBMITTED') or submitted_at is not null`,
    )
    .execute();
  // One sitting at a time per student and exam.
  await sql`
    create unique index uq_exam_attempts_one_in_progress on exam_attempts (exam_id, student_id)
    where status = 'IN_PROGRESS'
  `.execute(db);
  await db.schema
    .createIndex('ix_exam_attempts_student_created_at')
    .on('exam_attempts')
    .columns(['student_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_exam_attempts_exam_status')
    .on('exam_attempts')
    .columns(['exam_id', 'status'])
    .execute();
  await db.schema
    .createIndex('ix_exam_attempts_organization_school')
    .on('exam_attempts')
    .columns(['organization_id', 'school_id', 'created_at'])
    .execute();
  // Auto-submit sweep: attempts still open past their deadline.
  await sql`
    create index ix_exam_attempts_open_expires_at on exam_attempts (expires_at)
    where status = 'IN_PROGRESS'
  `.execute(db);
  await db.schema
    .createIndex('ix_exam_attempts_registration_id')
    .on('exam_attempts')
    .column('registration_id')
    .execute();
  await withUpdatedAtTrigger(db, 'exam_attempts');

  // --- attempt_answers -------------------------------------------------------------------------
  await db.schema
    .createTable('attempt_answers')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('question_id', 'uuid', (col) =>
      col.notNull().references('questions.id').onDelete('restrict'),
    )
    .addColumn('selected_option_ids', sql`uuid[]`)
    .addColumn('answer_text', 'varchar(2000)')
    .addColumn('numeric_answer', 'numeric(18, 6)')
    .addColumn('is_marked_for_review', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('time_spent_seconds', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('answered_at', 'timestamptz')
    // Filled in when the attempt is scored.
    .addColumn('is_correct', 'boolean')
    .addColumn('marks_awarded', 'numeric(6, 2)')
    .$call(timestamps)
    .addUniqueConstraint('uq_attempt_answers_attempt_question', ['attempt_id', 'question_id'])
    .addCheckConstraint('ck_attempt_answers_time_spent', sql`time_spent_seconds >= 0`)
    .execute();
  await db.schema
    .createIndex('ix_attempt_answers_question_id')
    .on('attempt_answers')
    .column('question_id')
    .execute();
  await withUpdatedAtTrigger(db, 'attempt_answers');

  // --- results -------------------------------------------------------------------------------
  await db.schema
    .createTable('results')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('restrict'),
    )
    .addColumn('total_marks', 'numeric(8, 2)', (col) => col.notNull())
    .addColumn('marks_obtained', 'numeric(8, 2)', (col) => col.notNull())
    .addColumn('percentage', 'numeric(5, 2)', (col) => col.notNull())
    .addColumn('correct_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('incorrect_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('unanswered_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('rank', 'integer')
    .addColumn('percentile', 'numeric(5, 2)')
    .addColumn('grade', 'varchar(10)')
    .addColumn('outcome', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('PROVISIONAL'))
    .addColumn('computed_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('published_at', 'timestamptz')
    .addColumn('published_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    // Manual changes keep the reason here; the before/after values go to audit_events.
    .addColumn('override_reason', 'varchar(500)')
    .$call(auditColumns)
    .addUniqueConstraint('uq_results_attempt_id', ['attempt_id'])
    .addCheckConstraint('ck_results_outcome', sql`outcome in ('PASS', 'FAIL', 'DISQUALIFIED')`)
    .addCheckConstraint(
      'ck_results_status',
      sql`status in ('PROVISIONAL', 'PUBLISHED', 'WITHHELD')`,
    )
    .addCheckConstraint(
      'ck_results_marks',
      sql`total_marks > 0 and percentage between 0 and 100
        and correct_count >= 0 and incorrect_count >= 0 and unanswered_count >= 0`,
    )
    .addCheckConstraint(
      'ck_results_percentile',
      sql`percentile is null or percentile between 0 and 100`,
    )
    .addCheckConstraint(
      'ck_results_published',
      sql`status <> 'PUBLISHED' or published_at is not null`,
    )
    .execute();
  await db.schema
    .createIndex('ix_results_exam_status')
    .on('results')
    .columns(['exam_id', 'status'])
    .execute();
  await db.schema
    .createIndex('ix_results_student_id')
    .on('results')
    .columns(['student_id', 'computed_at'])
    .execute();
  await db.schema
    .createIndex('ix_results_organization_school')
    .on('results')
    .columns(['organization_id', 'school_id', 'exam_id'])
    .execute();
  await withUpdatedAtTrigger(db, 'results');

  await db.schema
    .createTable('result_section_scores')
    .addColumn('result_id', 'uuid', (col) =>
      col.notNull().references('results.id').onDelete('cascade'),
    )
    .addColumn('section', 'varchar(100)', (col) => col.notNull())
    .addColumn('total_marks', 'numeric(8, 2)', (col) => col.notNull())
    .addColumn('marks_obtained', 'numeric(8, 2)', (col) => col.notNull())
    .addColumn('correct_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('incorrect_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('unanswered_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('time_spent_seconds', 'integer', (col) => col.notNull().defaultTo(0))
    .addPrimaryKeyConstraint('pk_result_section_scores', ['result_id', 'section'])
    .addCheckConstraint('ck_result_section_scores_total', sql`total_marks > 0`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('result_section_scores').execute();
  await db.schema.dropTable('results').execute();
  await db.schema.dropTable('attempt_answers').execute();
  await db.schema.dropTable('exam_attempts').execute();
  await db.schema.dropTable('exam_registrations').execute();
}
