import { type Kysely, sql } from 'kysely';

/**
 * Marks-based scoring of practice tests (scorecard and review).
 *
 * - `practice_attempt_questions.max_marks` / `marks_awarded`: the marks of the question
 *   (`questions.default_marks`) and what the answer earned, written when the attempt is
 *   finalized. Practice has no negative marking.
 * - `practice_attempts.score` / `total_marks`: the finalized totals, so the scorecard and the
 *   results history read them back instead of recomputing. `score_percentage` becomes
 *   `score / total_marks`.
 *
 * Attempts finalized before this migration have NULLs; they read as one mark per question.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('practice_attempt_questions')
    .addColumn('max_marks', 'numeric(8, 2)')
    .addColumn('marks_awarded', 'numeric(8, 2)')
    .execute();
  await db.schema
    .alterTable('practice_attempts')
    .addColumn('score', 'numeric(10, 2)')
    .addColumn('total_marks', 'numeric(10, 2)')
    .execute();
  await sql`
    alter table practice_attempts add constraint ck_practice_attempts_marks
      check (score is null or (total_marks is not null and score >= 0 and score <= total_marks))
  `.execute(db);
  // The history lists a student's completed attempts newest first.
  await sql`
    create index ix_practice_attempts_student_history
      on practice_attempts (student_id, completed_at desc, id)
      where status = 'COMPLETED' and student_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_practice_attempts_student_history`.execute(db);
  await sql`alter table practice_attempts drop constraint if exists ck_practice_attempts_marks`.execute(
    db,
  );
  await db.schema
    .alterTable('practice_attempts')
    .dropColumn('total_marks')
    .dropColumn('score')
    .execute();
  await db.schema
    .alterTable('practice_attempt_questions')
    .dropColumn('marks_awarded')
    .dropColumn('max_marks')
    .execute();
}
