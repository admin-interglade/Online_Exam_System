import { type Kysely, sql } from 'kysely';

/**
 * Student result view (docs/student-result-api.md):
 * - `exam_section_statistics`: the anonymous per-section average and top score of an exam's
 *   ranking population, written by every ranking run in the same transaction as `exam_rankings`,
 *   so a student's comparison always uses the same population as their rank and percentile. Only
 *   aggregates are stored: never a student, an attempt or an evaluation id.
 * - Backfill: exams that were already ranked get their statistics from the current rankings.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table exam_section_statistics (
      exam_id uuid not null references exams (id) on delete cascade,
      section_position integer not null,
      population integer not null check (population > 0),
      average_score numeric(10, 2) not null,
      top_score numeric(10, 2) not null,
      ranking_run_id uuid references exam_ranking_runs (id) on delete set null,
      computed_at timestamptz not null default now(),
      primary key (exam_id, section_position)
    )
  `.execute(db);

  await sql`
    insert into exam_section_statistics
      (exam_id, section_position, population, average_score, top_score, ranking_run_id, computed_at)
    select rk.exam_id, es.section_position, count(*)::int, round(avg(es.score), 2), max(es.score),
           max(rk.ranking_run_id::text)::uuid, max(rk.computed_at)
    from exam_rankings rk
    join exam_evaluation_sections es on es.evaluation_id = rk.evaluation_id
    group by rk.exam_id, es.section_position
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table exam_section_statistics`.execute(db);
}
