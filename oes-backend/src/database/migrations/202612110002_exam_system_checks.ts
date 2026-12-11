import { type Kysely, sql } from 'kysely';

import { organizationColumn } from '../migration-helpers.js';

/**
 * The pre-exam system check (ADR 0022, docs/exam-instructions-api.md).
 *
 * - `exam_system_checks`: one row per student, exam and check session (a run of the browser's
 *   checks). It keeps the results as the browser reported them, the overall status computed by
 *   the server, the server time, the IP and the user agent. It is advisory: the server cannot
 *   verify what the browser measured, and starting an exam never depends on it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('exam_system_checks')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('check_session_id', 'varchar(64)', (col) => col.notNull())
    .addColumn('overall_status', 'text', (col) => col.notNull())
    .addColumn('results', 'jsonb', (col) => col.notNull())
    .addColumn('ip', 'varchar(64)')
    .addColumn('user_agent', 'varchar(512)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_exam_system_checks_student_exam_session', [
      'student_id',
      'exam_id',
      'check_session_id',
    ])
    .addCheckConstraint(
      'ck_exam_system_checks_status',
      sql`overall_status in ('PASSED', 'WARNING', 'FAILED')`,
    )
    .addCheckConstraint(
      'ck_exam_system_checks_session',
      sql`check_session_id ~ '^[A-Za-z0-9_-]{8,64}$'`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_system_checks_exam_created')
    .on('exam_system_checks')
    .columns(['exam_id', 'created_at'])
    .execute();
  // The hourly limit counts a student's runs of one exam by time.
  await db.schema
    .createIndex('ix_exam_system_checks_student_exam_created')
    .on('exam_system_checks')
    .columns(['student_id', 'exam_id', 'created_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('exam_system_checks').execute();
}
