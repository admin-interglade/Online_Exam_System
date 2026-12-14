import { type Kysely, sql } from 'kysely';

/**
 * Taking the exam (docs/exam-runner-api.md).
 *
 * - `exam_attempt_questions`: the questions an attempt was composed of when it started (order,
 *   section, marks), so a reload or a later template edit never changes them. `visited_at`
 *   feeds the question palette.
 * - `exam_attempts`: the highest section the student entered (sequential navigation), the last
 *   time the attempt was touched and how it was submitted.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('exam_attempt_questions')
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('question_id', 'uuid', (col) =>
      col.notNull().references('questions.id').onDelete('restrict'),
    )
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('section_position', 'integer', (col) => col.notNull())
    .addColumn('section_name', 'varchar(100)', (col) => col.notNull())
    .addColumn('marks', 'numeric(6, 2)', (col) => col.notNull())
    .addColumn('negative_marks', 'numeric(6, 2)', (col) => col.notNull().defaultTo(0))
    .addColumn('visited_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_exam_attempt_questions', ['attempt_id', 'question_id'])
    .addUniqueConstraint('uq_exam_attempt_questions_position', ['attempt_id', 'position'])
    .addCheckConstraint(
      'ck_exam_attempt_questions_values',
      sql`position >= 1 and section_position >= 1 and marks > 0 and negative_marks >= 0`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_attempt_questions_section')
    .on('exam_attempt_questions')
    .columns(['attempt_id', 'section_position'])
    .execute();

  await sql`
    alter table exam_attempts
      add column current_section_position smallint not null default 1,
      add column last_activity_at timestamptz,
      add column submission_type text,
      add constraint ck_exam_attempts_submission_type
        check (submission_type is null or submission_type in ('MANUAL', 'AUTO', 'TIMEOUT')),
      add constraint ck_exam_attempts_current_section check (current_section_position >= 1)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table exam_attempts
      drop constraint ck_exam_attempts_current_section,
      drop constraint ck_exam_attempts_submission_type,
      drop column submission_type,
      drop column last_activity_at,
      drop column current_section_position
  `.execute(db);
  await db.schema.dropTable('exam_attempt_questions').execute();
}
