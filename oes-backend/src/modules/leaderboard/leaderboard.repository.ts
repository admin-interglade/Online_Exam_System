import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { RankColumn, RankingRule } from './leaderboard.rules.js';
import type { SnapshotStatus } from './leaderboard.tables.js';

/** Data access of docs/leaderboard-api.md. No business rule lives here. */

export interface ExamGroupRow {
  exam_id: string;
  title: string;
  organization_id: string;
  exam_level_id: string;
  level_code: string;
  level_name: string;
  starts_at: Date | null;
}

export interface LevelExamRow {
  id: string;
  title: string;
  starts_at: Date | null;
}

export interface RulesRow {
  rule_version: number;
  rules: unknown;
  created_at: Date;
  created_by: string | null;
}

export interface SnapshotRow {
  id: string;
  organization_id: string;
  exam_level_id: string;
  level_code: string;
  level_name: string;
  exam_cycle: string;
  exam_ids: string[];
  ranking_version: number;
  rule_version: number | null;
  rules: unknown;
  status: SnapshotStatus;
  processed_students: number;
  error_code: string | null;
  error_message: string | null;
  started_at: Date;
  completed_at: Date | null;
  published_at: Date | null;
}

export interface PopulationRow {
  result_id: string;
  student_id: string;
  exam_id: string;
  evaluation_id: string | null;
  score: string;
  percentage: string;
  school_id: string | null;
  category_id: string | null;
  region: string | null;
  time_taken_seconds: number | null;
  submitted_at: Date | null;
}

export interface EntryInsert {
  studentId: string;
  resultId: string;
  examId: string;
  schoolId: string | null;
  categoryId: string | null;
  region: string | null;
  overallRank: number;
  schoolRank: number | null;
  categoryRank: number | null;
  regionRank: number | null;
  score: number;
  percentage: number;
  percentile: number;
  timeTakenSeconds: number | null;
  submittedAt: Date | null;
}

export interface EntryFilter {
  schoolId?: string | undefined;
  categoryId?: string | undefined;
  region?: string | undefined;
}

export interface RankingRow {
  student_id: string;
  rank: number;
  full_name: string;
  school_name: string | null;
  score: string;
  percentage: string;
}

export interface EntryRow {
  student_id: string;
  school_id: string | null;
  category_id: string | null;
  region: string | null;
  overall_rank: number;
  school_rank: number | null;
  category_rank: number | null;
  region_rank: number | null;
  score: string;
  percentage: string;
  percentile: string;
}

const INSERT_BATCH = 1_000;

const SNAPSHOT_COLUMNS = sql`
  ls.id, ls.organization_id, ls.exam_level_id, ls.level_code, l.name as level_name, ls.exam_cycle,
  ls.exam_ids, ls.ranking_version, ls.rule_version, ls.rules, ls.status, ls.processed_students,
  ls.error_code, ls.error_message, ls.started_at, ls.completed_at, ls.published_at
`;

function entryFilters(filter: EntryFilter) {
  return sql.join(
    [
      sql`true`,
      ...(filter.schoolId ? [sql`le.school_id = ${filter.schoolId}`] : []),
      ...(filter.categoryId ? [sql`le.category_id = ${filter.categoryId}`] : []),
      ...(filter.region ? [sql`le.region = ${filter.region}`] : []),
    ],
    sql` and `,
  );
}

export class LeaderboardRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- exams -----------------------------------------------------------------------------------

  /** An exam of the organization with its level; undefined for another tenant's exam. */
  async examGroup(organizationId: string, examId: string): Promise<ExamGroupRow | undefined> {
    const result = await sql<ExamGroupRow>`
      select e.id as exam_id, e.title, e.organization_id, e.exam_level_id,
             l.code as level_code, l.name as level_name, e.starts_at
      from exams e join exam_levels l on l.id = e.exam_level_id
      where e.id = ${examId} and e.organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Every exam of the organization at a level that was not cancelled. */
  async examsOfLevel(organizationId: string, levelId: string): Promise<LevelExamRow[]> {
    const result = await sql<LevelExamRow>`
      select id, title, starts_at from exams
      where organization_id = ${organizationId} and exam_level_id = ${levelId}
        and status <> 'CANCELLED'
      order by starts_at nulls last, id
    `.execute(this.db);
    return result.rows;
  }

  /** Serializes calculations and publications of one group (transaction-scoped lock). */
  async lockGroup(organizationId: string, levelId: string, cycle: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtext(${`leaderboard:${organizationId}:${levelId}:${cycle}`}))`.execute(
      this.db,
    );
  }

  // --- rules -----------------------------------------------------------------------------------

  async activeRules(organizationId: string, levelId: string): Promise<RulesRow | undefined> {
    return this.db
      .selectFrom('leaderboard_rules')
      .select(['rule_version', 'rules', 'created_at', 'created_by'])
      .where('organization_id', '=', organizationId)
      .where('exam_level_id', '=', levelId)
      .where('status', '=', 'ACTIVE')
      .executeTakeFirst();
  }

  async lockRules(organizationId: string, levelId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtext(${`leaderboard-rules:${organizationId}:${levelId}`}))`.execute(
      this.db,
    );
  }

  async saveRules(values: {
    organizationId: string;
    levelId: string;
    examId: string;
    version: number;
    rules: readonly RankingRule[];
    userId: string;
  }): Promise<RulesRow> {
    await this.db
      .updateTable('leaderboard_rules')
      .set({ status: 'SUPERSEDED' })
      .where('organization_id', '=', values.organizationId)
      .where('exam_level_id', '=', values.levelId)
      .where('status', '=', 'ACTIVE')
      .execute();
    return this.db
      .insertInto('leaderboard_rules')
      .values({
        organization_id: values.organizationId,
        exam_level_id: values.levelId,
        exam_id: values.examId,
        rule_version: values.version,
        rules: JSON.stringify(values.rules),
        created_by: values.userId,
      })
      .returning(['rule_version', 'rules', 'created_at', 'created_by'])
      .executeTakeFirstOrThrow();
  }

  // --- snapshots -------------------------------------------------------------------------------

  async latestSnapshot(
    organizationId: string,
    levelId: string,
    cycle: string,
  ): Promise<SnapshotRow | undefined> {
    const result = await sql<SnapshotRow>`
      select ${SNAPSHOT_COLUMNS}
      from leaderboard_snapshots ls join exam_levels l on l.id = ls.exam_level_id
      where ls.organization_id = ${organizationId} and ls.exam_level_id = ${levelId}
        and ls.exam_cycle = ${cycle}
      order by ls.ranking_version desc limit 1
    `.execute(this.db);
    return result.rows[0];
  }

  async snapshotByStatus(
    organizationId: string,
    levelId: string,
    cycle: string,
    status: SnapshotStatus,
  ): Promise<SnapshotRow | undefined> {
    const result = await sql<SnapshotRow>`
      select ${SNAPSHOT_COLUMNS}
      from leaderboard_snapshots ls join exam_levels l on l.id = ls.exam_level_id
      where ls.organization_id = ${organizationId} and ls.exam_level_id = ${levelId}
        and ls.exam_cycle = ${cycle} and ls.status = ${status}
      order by ls.ranking_version desc limit 1
    `.execute(this.db);
    return result.rows[0];
  }

  async snapshotByVersion(
    organizationId: string,
    levelId: string,
    cycle: string,
    version: number,
  ): Promise<SnapshotRow | undefined> {
    const result = await sql<SnapshotRow>`
      select ${SNAPSHOT_COLUMNS}
      from leaderboard_snapshots ls join exam_levels l on l.id = ls.exam_level_id
      where ls.organization_id = ${organizationId} and ls.exam_level_id = ${levelId}
        and ls.exam_cycle = ${cycle} and ls.ranking_version = ${version}
    `.execute(this.db);
    return result.rows[0];
  }

  /** A calculation left CALCULATING by a crashed process stops blocking its group. */
  async failStaleCalculations(
    organizationId: string,
    levelId: string,
    cycle: string,
    startedBefore: Date,
  ): Promise<void> {
    await this.db
      .updateTable('leaderboard_snapshots')
      .set({
        status: 'FAILED',
        error_code: 'CALCULATION_ABANDONED',
        error_message: 'The calculation did not finish.',
        completed_at: new Date(),
      })
      .where('organization_id', '=', organizationId)
      .where('exam_level_id', '=', levelId)
      .where('exam_cycle', '=', cycle)
      .where('status', '=', 'CALCULATING')
      .where('started_at', '<', startedBefore)
      .execute();
  }

  async nextRankingVersion(organizationId: string, levelId: string, cycle: string) {
    const row = await this.db
      .selectFrom('leaderboard_snapshots')
      .select((eb) => eb.fn.max('ranking_version').as('version'))
      .where('organization_id', '=', organizationId)
      .where('exam_level_id', '=', levelId)
      .where('exam_cycle', '=', cycle)
      .executeTakeFirst();
    return (row?.version ?? 0) + 1;
  }

  async insertSnapshot(values: {
    organizationId: string;
    levelId: string;
    levelCode: string;
    cycle: string;
    examId: string;
    examIds: string[];
    version: number;
    ruleVersion: number | null;
    rules: readonly RankingRule[];
    userId: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('leaderboard_snapshots')
      .values({
        organization_id: values.organizationId,
        exam_level_id: values.levelId,
        level_code: values.levelCode,
        exam_cycle: values.cycle,
        exam_id: values.examId,
        exam_ids: values.examIds,
        ranking_version: values.version,
        rule_version: values.ruleVersion,
        rules: JSON.stringify(values.rules),
        calculated_by: values.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async completeSnapshot(snapshotId: string, processed: number, at: Date): Promise<void> {
    await this.db
      .updateTable('leaderboard_snapshots')
      .set({ status: 'COMPLETED', processed_students: processed, completed_at: at })
      .where('id', '=', snapshotId)
      .where('status', '=', 'CALCULATING')
      .execute();
  }

  async failSnapshot(snapshotId: string, code: string, message: string, at: Date) {
    await this.db
      .updateTable('leaderboard_snapshots')
      .set({ status: 'FAILED', error_code: code, error_message: message, completed_at: at })
      .where('id', '=', snapshotId)
      .where('status', '=', 'CALCULATING')
      .execute();
  }

  /** The published snapshot becomes SUPERSEDED and `snapshotId` PUBLISHED (caller holds the lock). */
  async publish(snapshotId: string, previousId: string | null, userId: string, at: Date) {
    if (previousId) {
      await this.db
        .updateTable('leaderboard_snapshots')
        .set({ status: 'SUPERSEDED', superseded_at: at })
        .where('id', '=', previousId)
        .where('status', '=', 'PUBLISHED')
        .execute();
    }
    await this.db
      .updateTable('leaderboard_snapshots')
      .set({ status: 'PUBLISHED', published_at: at, published_by: userId })
      .where('id', '=', snapshotId)
      .where('status', '=', 'COMPLETED')
      .execute();
  }

  // --- population ------------------------------------------------------------------------------

  /**
   * The ranking population of a group: for each student, their latest published, eligible
   * result among the exams (finished attempt, not disqualified, not withheld). School and
   * category come from the evaluation (as at the exam), the region from that school's state.
   */
  async population(organizationId: string, examIds: readonly string[]): Promise<PopulationRow[]> {
    if (examIds.length === 0) return [];
    const result = await sql<PopulationRow>`
      select distinct on (r.student_id)
             r.id as result_id, r.student_id, r.exam_id, ev.id as evaluation_id,
             r.marks_obtained as score, r.percentage,
             coalesce(ev.school_id, a.school_id, sp.school_id) as school_id,
             coalesce(ev.category_id, sp.category_id) as category_id,
             nullif(btrim(s.state), '') as region,
             floor(extract(epoch from (a.submitted_at - a.started_at)))::int as time_taken_seconds,
             a.submitted_at
      from results r
      join exam_attempts a on a.id = r.attempt_id
      join student_profiles sp on sp.user_id = r.student_id
      left join exam_evaluations ev
        on ev.attempt_id = r.attempt_id and ev.is_active and ev.status = 'COMPLETED'
      left join schools s on s.id = coalesce(ev.school_id, a.school_id, sp.school_id)
      where r.organization_id = ${organizationId}
        and r.exam_id = any(${sql.val(examIds)}::uuid[])
        and r.status = 'PUBLISHED' and r.outcome <> 'DISQUALIFIED'
        and a.status <> 'DISQUALIFIED' and a.status <> 'IN_PROGRESS'
      order by r.student_id, a.submitted_at desc nulls last, r.id
    `.execute(this.db);
    return result.rows;
  }

  /** Section scores of the given evaluations at the given section positions. */
  async sectionScores(evaluationIds: readonly string[], positions: readonly number[]) {
    if (evaluationIds.length === 0 || positions.length === 0) return [];
    const result = await sql<{ evaluation_id: string; section_position: number; score: string }>`
      select evaluation_id, section_position, score from exam_evaluation_sections
      where evaluation_id = any(${sql.val(evaluationIds)}::uuid[])
        and section_position = any(${sql.val(positions)}::int[])
    `.execute(this.db);
    return result.rows;
  }

  async insertEntries(snapshotId: string, entries: readonly EntryInsert[]): Promise<void> {
    for (let start = 0; start < entries.length; start += INSERT_BATCH) {
      await this.db
        .insertInto('leaderboard_entries')
        .values(
          entries.slice(start, start + INSERT_BATCH).map((entry) => ({
            snapshot_id: snapshotId,
            student_id: entry.studentId,
            result_id: entry.resultId,
            exam_id: entry.examId,
            school_id: entry.schoolId,
            category_id: entry.categoryId,
            region: entry.region,
            overall_rank: entry.overallRank,
            school_rank: entry.schoolRank,
            category_rank: entry.categoryRank,
            region_rank: entry.regionRank,
            score: entry.score,
            percentage: entry.percentage,
            percentile: entry.percentile,
            time_taken_seconds: entry.timeTakenSeconds,
            submission_time: entry.submittedAt,
          })),
        )
        .execute();
    }
  }

  /** Eligible published results now, and whether any changed after `since`. */
  async publishedResultFacts(
    organizationId: string,
    examIds: readonly string[],
    since: Date | null,
  ) {
    if (examIds.length === 0) return { count: 0, changedSince: false };
    const result = await sql<{ count: string; changed: boolean }>`
      select count(distinct r.student_id) as count,
             coalesce(bool_or(${since ? sql`r.updated_at > ${since}` : sql`false`}), false) as changed
      from results r
      where r.organization_id = ${organizationId}
        and r.exam_id = any(${sql.val(examIds)}::uuid[])
        and r.status = 'PUBLISHED' and r.outcome <> 'DISQUALIFIED'
    `.execute(this.db);
    const row = result.rows[0];
    return { count: Number(row?.count ?? 0), changedSince: row?.changed ?? false };
  }

  // --- student reads ---------------------------------------------------------------------------

  async studentOrganization(userId: string): Promise<string | undefined> {
    const row = await this.db
      .selectFrom('student_profiles')
      .select('organization_id')
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return row?.organization_id;
  }

  /** Published snapshots of the organization, newest first. */
  async publishedSnapshots(organizationId: string): Promise<SnapshotRow[]> {
    const result = await sql<SnapshotRow>`
      select ${SNAPSHOT_COLUMNS}
      from leaderboard_snapshots ls join exam_levels l on l.id = ls.exam_level_id
      where ls.organization_id = ${organizationId} and ls.status = 'PUBLISHED'
      order by ls.exam_cycle desc, l.sequence, ls.published_at desc
    `.execute(this.db);
    return result.rows;
  }

  /** Published snapshots in which the student is ranked, newest publication first. */
  async snapshotsWithStudent(organizationId: string, studentId: string): Promise<string[]> {
    const result = await sql<{ id: string }>`
      select ls.id from leaderboard_snapshots ls
      join leaderboard_entries le on le.snapshot_id = ls.id and le.student_id = ${studentId}
      where ls.organization_id = ${organizationId} and ls.status = 'PUBLISHED'
      order by ls.published_at desc
    `.execute(this.db);
    return result.rows.map((row) => row.id);
  }

  async entryOf(snapshotId: string, studentId: string): Promise<EntryRow | undefined> {
    return this.db
      .selectFrom('leaderboard_entries')
      .select([
        'student_id',
        'school_id',
        'category_id',
        'region',
        'overall_rank',
        'school_rank',
        'category_rank',
        'region_rank',
        'score',
        'percentage',
        'percentile',
      ])
      .where('snapshot_id', '=', snapshotId)
      .where('student_id', '=', studentId)
      .executeTakeFirst();
  }

  async hasEntries(snapshotId: string, filter: EntryFilter): Promise<boolean> {
    const result = await sql<{ found: boolean }>`
      select exists (
        select 1 from leaderboard_entries le
        where le.snapshot_id = ${snapshotId} and ${entryFilters(filter)}
      ) as found
    `.execute(this.db);
    return result.rows[0]?.found ?? false;
  }

  /** One page of a ranking, ordered by the scope's pre-calculated rank (index-backed). */
  async rankingPage(
    snapshotId: string,
    rankColumn: RankColumn,
    filter: EntryFilter,
    page: { limit: number; offset: number },
  ): Promise<{ rows: RankingRow[]; total: number }> {
    const rank = sql.ref(`le.${rankColumn}`);
    const where = sql`le.snapshot_id = ${snapshotId} and ${rank} is not null and ${entryFilters(filter)}`;
    const [rows, total] = await Promise.all([
      sql<RankingRow>`
        select le.student_id, ${rank} as rank, sp.full_name, s.name as school_name,
               le.score, le.percentage
        from leaderboard_entries le
        join student_profiles sp on sp.user_id = le.student_id
        left join schools s on s.id = le.school_id
        where ${where}
        order by ${rank}, le.student_id
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ count: string }>`
        select count(*) as count from leaderboard_entries le where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  /** The filter choices of a snapshot: only values that have ranked students. */
  async filterOptions(snapshotId: string) {
    const [categories, schools, regions] = await Promise.all([
      sql<{ id: string; name: string }>`
        select c.id, c.name from student_categories c
        where c.id in (select distinct category_id from leaderboard_entries
                       where snapshot_id = ${snapshotId} and category_id is not null)
        order by c.name
      `.execute(this.db),
      sql<{ id: string; name: string }>`
        select s.id, s.name from schools s
        where s.id in (select distinct school_id from leaderboard_entries
                       where snapshot_id = ${snapshotId} and school_id is not null)
        order by s.name
      `.execute(this.db),
      sql<{ region: string }>`
        select distinct region from leaderboard_entries
        where snapshot_id = ${snapshotId} and region is not null
        order by region
      `.execute(this.db),
    ]);
    return {
      categories: categories.rows,
      schools: schools.rows,
      regions: regions.rows.map((row) => row.region),
    };
  }
}
