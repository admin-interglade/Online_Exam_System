import { type Kysely, sql } from 'kysely';

/**
 * Per-exam device-access policy (docs/exam-device-access-api.md): `exams.mobile_exam_allowed`.
 * Defaults to true, so every existing exam keeps behaving exactly as before. When false, phones
 * cannot start the exam; tablets and computers are unaffected.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table exams add column mobile_exam_allowed boolean not null default true`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table exams drop column if exists mobile_exam_allowed`.execute(db);
}
