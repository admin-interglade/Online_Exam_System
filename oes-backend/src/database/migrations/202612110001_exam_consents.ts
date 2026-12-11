import { type Kysely, sql } from 'kysely';

import { organizationColumn } from '../migration-helpers.js';

/**
 * Exam start eligibility (ADR 0022): the consent a student records before an exam and the
 * indexes the eligibility checks read.
 *
 * - `exam_consents`: one row per student, exam and consent version. The accepted time is the
 *   server's (`now()`), never a client value. A student who accepted version 1 has not accepted
 *   version 2, so changing the version asks again.
 * - Indexes for the checks: a student's attempts of an exam by status, and a student's payments
 *   by purpose and status (the registration fee check).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('exam_consents')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('consent_version', 'varchar(20)', (col) => col.notNull())
    .addColumn('accepted_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('ip', 'varchar(64)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_exam_consents_student_exam_version', [
      'student_id',
      'exam_id',
      'consent_version',
    ])
    .addCheckConstraint('ck_exam_consents_version', sql`btrim(consent_version) <> ''`)
    .execute();
  await db.schema
    .createIndex('ix_exam_consents_exam_id')
    .on('exam_consents')
    .column('exam_id')
    .execute();

  await sql`
    create index if not exists ix_exam_attempts_student_exam_status
      on exam_attempts (student_id, exam_id, status)
  `.execute(db);
  await sql`
    create index if not exists ix_payments_student_purpose_status
      on payments (student_id, purpose, status)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_payments_student_purpose_status`.execute(db);
  await sql`drop index if exists ix_exam_attempts_student_exam_status`.execute(db);
  await db.schema.dropTable('exam_consents').execute();
}
