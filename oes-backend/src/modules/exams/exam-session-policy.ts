import type { DbExecutor } from '../../database/transaction.js';

/**
 * How an exam in progress affects the student's sign-in session (ADR 0007). The exams module
 * owns attempts; the auth module asks it, through this function, whether a session that would
 * otherwise have timed out must stay valid because the student is sitting an exam.
 *
 * Returns the hard deadline of the student's open attempt (`IN_PROGRESS` and not yet past
 * `expires_at`), or `null` when there is none. Submitted, auto-submitted, abandoned and
 * disqualified attempts never hold a session open, so forced submission and disqualification
 * end the exemption immediately.
 */
export async function activeExamAttemptDeadline(
  db: DbExecutor,
  studentId: string,
  now: Date,
): Promise<Date | null> {
  const row = await db
    .selectFrom('exam_attempts')
    .select('expires_at')
    .where('student_id', '=', studentId)
    .where('status', '=', 'IN_PROGRESS')
    .where('expires_at', '>', now)
    .orderBy('expires_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row?.expires_at ?? null;
}
