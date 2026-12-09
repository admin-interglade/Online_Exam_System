import type { Insertable } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { ExamRegistrationsTable } from './payments.tables.js';

/** Data access for a student's own exam registrations. */
export class ExamRegistrationsRepository {
  constructor(private readonly db: DbExecutor) {}

  findOwn(studentId: string, examId: string) {
    return this.db
      .selectFrom('exam_registrations')
      .select(['id', 'exam_id', 'status'])
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .executeTakeFirst();
  }

  /** Inserts once per exam and student; `undefined` when a row already exists. */
  insert(values: Insertable<ExamRegistrationsTable>) {
    return this.db
      .insertInto('exam_registrations')
      .values(values)
      .onConflict((conflict) => conflict.columns(['exam_id', 'student_id']).doNothing())
      .returning(['id', 'exam_id', 'status'])
      .executeTakeFirst();
  }
}
