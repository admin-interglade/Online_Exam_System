import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

/**
 * The exam levels a student has qualified for: a PUBLISHED result whose active, completed
 * evaluation is QUALIFIED, for an exam of that level. This is the stored qualification the
 * next-level eligibility uses (never a score threshold). A student who never sat the level,
 * or whose result is unpublished or NOT_QUALIFIED, has not qualified for it.
 */
export async function qualifiedLevelIds(db: DbExecutor, studentId: string): Promise<string[]> {
  const result = await sql<{ exam_level_id: string }>`
    select distinct e.exam_level_id
    from exam_evaluations ev
    join results r on r.attempt_id = ev.attempt_id and r.status = 'PUBLISHED'
    join exams e on e.id = ev.exam_id
    where ev.student_id = ${studentId}
      and ev.is_active and ev.status = 'COMPLETED' and ev.qualification_status = 'QUALIFIED'
      and e.exam_level_id is not null
  `.execute(db);
  return result.rows.map((row) => row.exam_level_id);
}
