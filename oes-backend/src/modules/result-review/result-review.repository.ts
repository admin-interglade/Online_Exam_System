import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { ReviewListQuery } from './result-review.schemas.js';
import type {
  PublicationScope,
  PublicationStatus,
  ReviewDecision,
  StoredReviewStatus,
} from './result-review.tables.js';

/**
 * Data access of result review and publication. Every read is scoped to one exam (the service
 * has already checked it belongs to the caller's organization). Raw SQL because the review
 * state is derived from several modules' tables in one pass.
 */

/** Attempts that take part: finished with a paper, or disqualified during the exam. */
const PARTICIPATING = sql`(
  (a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')
    and exists (select 1 from exam_attempt_questions q where q.attempt_id = a.id))
  or a.status = 'DISQUALIFIED'
)`;

/** Statuses that can be released by a publication. */
const PUBLISHABLE = sql`('READY_TO_PUBLISH', 'APPROVED')`;
/** Statuses that make up the eligible population (statistics, eligible count). */
const ELIGIBLE = sql`('READY_TO_PUBLISH', 'APPROVED', 'PUBLISHED')`;

/**
 * One row per participating attempt of the exam with its derived review state. The CASE mirrors
 * `reviewStatusOf` / `needsReview` in result-review.rules.ts: change both together.
 */
function classified(examId: string, attemptId: string | null = null): RawBuilder<unknown> {
  return sql`
    base as (
      select a.id as attempt_id, a.student_id, a.attempt_number, a.status as attempt_status,
             a.started_at, a.submitted_at, a.submission_type,
             a.proctoring_review_status, a.flagged_at, a.integrity_score,
             r.id as result_id, r.status as result_status, r.review_status, r.published_at,
             ev.id as evaluation_id, ev.score, ev.maximum_marks, ev.percentage, ev.result,
             ev.qualification_status, ev.next_level_code, ev.evaluation_version, ev.evaluated_at,
             coalesce(ev.category_id, sp.category_id) as category_id,
             coalesce(ev.school_id, a.school_id) as school_id,
             sp.full_name as student_name, u.email,
             coalesce(pe.critical, 0)::int as critical_flags,
             coalesce(pe.warning, 0)::int as warning_flags
      from exam_attempts a
      join student_profiles sp on sp.user_id = a.student_id
      join users u on u.id = a.student_id
      left join results r on r.attempt_id = a.id
      left join exam_evaluations ev
        on ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED'
      left join lateral (
        select count(*) filter (where e.severity = 'CRITICAL') as critical,
               count(*) filter (where e.severity = 'WARNING') as warning
        from proctoring_events e where e.attempt_id = a.id
      ) pe on true
      where a.exam_id = ${examId} and ${PARTICIPATING}
        and (${attemptId}::uuid is null or a.id = ${attemptId})
    ),
    classified as (
      select base.*,
        (critical_flags + warning_flags) as flag_count,
        (proctoring_review_status = 'FLAGGED' or critical_flags > 0) as needs_review,
        case
          when attempt_status = 'DISQUALIFIED' then 'DISQUALIFIED'
          when evaluation_id is null or result_id is null then 'PENDING_EVALUATION'
          when result_status = 'PUBLISHED' then 'PUBLISHED'
          when review_status is not null then review_status
          when result_status = 'WITHHELD' then 'WITHHELD'
          when proctoring_review_status = 'FLAGGED' or critical_flags > 0 then 'PENDING_REVIEW'
          else 'READY_TO_PUBLISH'
        end as review_state
      from base
    )
  `;
}

function inScope(scope: PublicationScope, categoryIds: readonly string[]): RawBuilder<unknown> {
  if (scope === 'ALL') return sql`true`;
  return sql`category_id = any(${sql.val([...categoryIds])}::uuid[])`;
}

const num = (value: string | number | null | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

export interface ExamFacts {
  id: string;
  organization_id: string;
  title: string;
  starts_at: Date | null;
  level_code: string;
  level_name: string;
}

export interface ClassifiedRow {
  attempt_id: string;
  student_id: string;
  attempt_number: number;
  attempt_status: string;
  started_at: Date;
  submitted_at: Date | null;
  submission_type: string | null;
  proctoring_review_status: 'NONE' | 'FLAGGED' | null;
  flagged_at: Date | null;
  integrity_score: string | null;
  result_id: string | null;
  result_status: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD' | null;
  review_status: StoredReviewStatus | null;
  published_at: Date | null;
  evaluation_id: string | null;
  score: string | null;
  maximum_marks: string | null;
  percentage: string | null;
  result: 'PASS' | 'FAIL' | null;
  qualification_status: 'PENDING_RANKING' | 'QUALIFIED' | 'NOT_QUALIFIED' | null;
  next_level_code: string | null;
  evaluation_version: number | null;
  evaluated_at: Date | null;
  category_id: string | null;
  school_id: string | null;
  student_name: string;
  email: string | null;
  critical_flags: number;
  warning_flags: number;
  flag_count: number;
  needs_review: boolean;
  review_state: string;
}

export interface ListedRow extends ClassifiedRow {
  school_name: string | null;
  category_name: string | null;
  total_count: string;
}

export interface ScopeCountsRow {
  total: number;
  pendingEvaluation: number;
  pendingReview: number;
  toPublish: number;
  alreadyPublished: number;
  withheld: number;
  disqualified: number;
}

export interface PublicationRow {
  id: string;
  organization_id: string;
  exam_id: string;
  publication_version: number | null;
  scope: PublicationScope;
  category_ids: string[];
  status: PublicationStatus;
  scheduled_at: Date | null;
  published_at: Date | null;
  requested_by: string | null;
  published_by: string | null;
  eligible_count: number;
  published_count: number;
  withheld_count: number;
  disqualified_count: number;
  failure_code: string | null;
  failure_message: string | null;
  leaderboard_status: 'PENDING' | 'PUBLISHED' | 'SKIPPED' | 'FAILED';
  leaderboard_version: number | null;
  leaderboard_message: string | null;
  created_at: Date;
}

export class ResultReviewRepository {
  constructor(private readonly db: DbExecutor) {}

  async exam(examId: string): Promise<ExamFacts | undefined> {
    const result = await sql<ExamFacts>`
      select e.id, e.organization_id, e.title, e.starts_at, l.code as level_code,
             l.name as level_name
      from exams e join exam_levels l on l.id = e.exam_level_id
      where e.id = ${examId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Serializes review decisions and publications of one exam. */
  async lockExam(examId: string): Promise<void> {
    await sql`select id from exams where id = ${examId} for update`.execute(this.db);
  }

  async attemptExam(attemptId: string): Promise<{ exam_id: string } | undefined> {
    const result = await sql<{ exam_id: string }>`
      select exam_id from exam_attempts where id = ${attemptId}
    `.execute(this.db);
    return result.rows[0];
  }

  // --- summary -------------------------------------------------------------------------------

  async summary(examId: string) {
    const result = await sql<{
      total: number;
      evaluated: number;
      pending_evaluation: number;
      eligible: number;
      published: number;
      flagged: number;
      pending_review: number;
      withheld: number;
      disqualified: number;
      pass_count: number;
      fail_count: number;
      average_score: string | null;
      highest_score: string | null;
      lowest_score: string | null;
      band_0: number;
      band_1: number;
      band_2: number;
      band_3: number;
      band_4: number;
    }>`
      with ${classified(examId)}
      select
        count(*)::int as total,
        count(*) filter (where evaluation_id is not null)::int as evaluated,
        count(*) filter (where review_state = 'PENDING_EVALUATION')::int as pending_evaluation,
        count(*) filter (where review_state in ${ELIGIBLE})::int as eligible,
        count(*) filter (where review_state = 'PUBLISHED')::int as published,
        count(*) filter (where flag_count > 0 or needs_review)::int as flagged,
        count(*) filter (where review_state = 'PENDING_REVIEW')::int as pending_review,
        count(*) filter (where review_state = 'WITHHELD')::int as withheld,
        count(*) filter (where review_state = 'DISQUALIFIED')::int as disqualified,
        count(*) filter (where review_state in ${ELIGIBLE} and result = 'PASS')::int as pass_count,
        count(*) filter (where review_state in ${ELIGIBLE} and result = 'FAIL')::int as fail_count,
        round(avg(score) filter (where review_state in ${ELIGIBLE}), 2) as average_score,
        max(score) filter (where review_state in ${ELIGIBLE}) as highest_score,
        min(score) filter (where review_state in ${ELIGIBLE}) as lowest_score,
        count(*) filter (where review_state in ${ELIGIBLE} and percentage <= 20)::int as band_0,
        count(*) filter (where review_state in ${ELIGIBLE} and percentage > 20 and percentage <= 40)::int as band_1,
        count(*) filter (where review_state in ${ELIGIBLE} and percentage > 40 and percentage <= 60)::int as band_2,
        count(*) filter (where review_state in ${ELIGIBLE} and percentage > 60 and percentage <= 80)::int as band_3,
        count(*) filter (where review_state in ${ELIGIBLE} and percentage > 80)::int as band_4
      from classified
    `.execute(this.db);
    const row = result.rows[0];
    return {
      total: row?.total ?? 0,
      evaluated: row?.evaluated ?? 0,
      pendingEvaluation: row?.pending_evaluation ?? 0,
      eligible: row?.eligible ?? 0,
      published: row?.published ?? 0,
      flagged: row?.flagged ?? 0,
      pendingReview: row?.pending_review ?? 0,
      withheld: row?.withheld ?? 0,
      disqualified: row?.disqualified ?? 0,
      passCount: row?.pass_count ?? 0,
      failCount: row?.fail_count ?? 0,
      averageScore: num(row?.average_score),
      highestScore: num(row?.highest_score),
      lowestScore: num(row?.lowest_score),
      bands: [row?.band_0, row?.band_1, row?.band_2, row?.band_3, row?.band_4].map((v) => v ?? 0),
    };
  }

  // --- list ----------------------------------------------------------------------------------

  async list(examId: string, query: ReviewListQuery): Promise<ListedRow[]> {
    const filters: RawBuilder<unknown>[] = [];
    if (query.status) filters.push(sql`c.review_state = ${query.status}`);
    if (query.categoryId) filters.push(sql`c.category_id = ${query.categoryId}`);
    if (query.schoolId) filters.push(sql`c.school_id = ${query.schoolId}`);
    if (query.flagged === 'true') filters.push(sql`(c.flag_count > 0 or c.needs_review)`);
    if (query.flagged === 'false') filters.push(sql`(c.flag_count = 0 and not c.needs_review)`);
    if (query.severity === 'CRITICAL') filters.push(sql`c.critical_flags > 0`);
    if (query.severity === 'WARNING') filters.push(sql`c.warning_flags > 0`);
    if (query.qualificationStatus) {
      filters.push(sql`c.qualification_status = ${query.qualificationStatus}`);
    }
    if (query.minPercentage !== undefined)
      filters.push(sql`c.percentage >= ${query.minPercentage}`);
    if (query.maxPercentage !== undefined)
      filters.push(sql`c.percentage <= ${query.maxPercentage}`);
    if (query.attemptId) filters.push(sql`c.attempt_id = ${query.attemptId}`);
    if (query.search) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        query.search,
      );
      const pattern = `%${query.search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      filters.push(
        isUuid
          ? sql`c.attempt_id = ${query.search}::uuid`
          : sql`(c.student_name ilike ${pattern} or c.email ilike ${pattern})`,
      );
    }
    const where = filters.length > 0 ? sql.join(filters, sql` and `) : sql`true`;
    const offset = (query.page - 1) * query.pageSize;
    const result = await sql<ListedRow>`
      with ${classified(examId)}
      select c.*, s.name as school_name, sc.name as category_name,
             count(*) over () as total_count
      from classified c
      left join schools s on s.id = c.school_id
      left join student_categories sc on sc.id = c.category_id
      where ${where}
      order by
        case c.review_state
          when 'PENDING_REVIEW' then 0 when 'WITHHELD' then 1 when 'PENDING_EVALUATION' then 2
          else 3 end,
        c.flag_count desc, c.student_name, c.attempt_id
      limit ${query.pageSize} offset ${offset}
    `.execute(this.db);
    return result.rows;
  }

  /** Total of a filtered list whose requested page is past the end (no row to read it from). */
  async countOnly(examId: string, query: ReviewListQuery): Promise<number> {
    const rows = await this.list(examId, { ...query, page: 1, pageSize: 1 });
    return Number(rows[0]?.total_count ?? 0);
  }

  async options(examId: string) {
    const categories = await sql<{ id: string; name: string; count: number }>`
      with ${classified(examId)}
      select sc.id, sc.name, count(*)::int as count
      from classified c join student_categories sc on sc.id = c.category_id
      group by sc.id, sc.name order by sc.name
    `.execute(this.db);
    const schools = await sql<{ id: string; name: string; count: number }>`
      with ${classified(examId)}
      select s.id, s.name, count(*)::int as count
      from classified c join schools s on s.id = c.school_id
      group by s.id, s.name order by s.name
      limit 1000
    `.execute(this.db);
    return { categories: categories.rows, schools: schools.rows };
  }

  // --- one attempt -----------------------------------------------------------------------------

  async classifiedAttempt(examId: string, attemptId: string) {
    const result = await sql<
      ClassifiedRow & { school_name: string | null; category_name: string | null }
    >`
      with ${classified(examId, attemptId)}
      select c.*, s.name as school_name, sc.name as category_name
      from classified c
      left join schools s on s.id = c.school_id
      left join student_categories sc on sc.id = c.category_id
    `.execute(this.db);
    return result.rows[0];
  }

  /** The attempt's result row, locked for a decision. */
  async lockResult(attemptId: string) {
    const result = await sql<{ id: string; status: string; review_status: string | null }>`
      select id, status, review_status from results where attempt_id = ${attemptId} for update
    `.execute(this.db);
    return result.rows[0];
  }

  async sections(evaluationId: string) {
    return this.db
      .selectFrom('exam_evaluation_sections')
      .select([
        'section_position',
        'section_name',
        'score',
        'maximum_marks',
        'percentage',
        'correct_count',
        'incorrect_count',
        'unanswered_count',
      ])
      .where('evaluation_id', '=', evaluationId)
      .orderBy('section_position')
      .execute();
  }

  async latestJobStatus(attemptId: string): Promise<string | null> {
    const result = await sql<{ status: string }>`
      select status from exam_evaluation_jobs where attempt_id = ${attemptId}
      order by created_at desc limit 1
    `.execute(this.db);
    return result.rows[0]?.status ?? null;
  }

  async flags(attemptId: string, limit: number) {
    const result = await sql<{
      id: string;
      event_type: string;
      severity: 'WARNING' | 'CRITICAL';
      occurred_at: Date;
    }>`
      select id, event_type, severity, occurred_at from proctoring_events
      where attempt_id = ${attemptId} and severity in ('WARNING', 'CRITICAL')
      order by occurred_at, id
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  async flagCountsByType(attemptId: string) {
    const result = await sql<{ type: string; count: number }>`
      select event_type as type, count(*)::int as count from proctoring_events
      where attempt_id = ${attemptId} and severity in ('WARNING', 'CRITICAL')
      group by event_type order by count(*) desc, event_type
    `.execute(this.db);
    return result.rows;
  }

  async history(attemptId: string) {
    const result = await sql<{
      id: string;
      decision: ReviewDecision;
      reason: string | null;
      previous_status: string;
      new_status: string;
      reviewer_id: string;
      reviewer_name: string | null;
      created_at: Date;
    }>`
      select rr.id, rr.decision, rr.reason, rr.previous_status, rr.new_status, rr.reviewer_id,
             coalesce(u.display_name, u.email) as reviewer_name, rr.created_at
      from result_reviews rr left join users u on u.id = rr.reviewer_id
      where rr.attempt_id = ${attemptId}
      order by rr.created_at desc, rr.id
    `.execute(this.db);
    return result.rows;
  }

  // --- decisions -------------------------------------------------------------------------------

  async applyDecision(values: {
    resultId: string;
    reviewStatus: StoredReviewStatus;
    resultStatus: 'PROVISIONAL' | 'WITHHELD';
    reason: string | null;
    userId: string;
    now: Date;
  }): Promise<void> {
    await sql`
      update results
      set review_status = ${values.reviewStatus}, status = ${values.resultStatus},
          review_reason = ${values.reason}, reviewed_by = ${values.userId},
          reviewed_at = ${values.now}
      where id = ${values.resultId}
    `.execute(this.db);
  }

  async insertReview(values: {
    organizationId: string;
    examId: string;
    attemptId: string;
    resultId: string;
    reviewerId: string;
    decision: ReviewDecision;
    reason: string | null;
    previousStatus: string;
    newStatus: string;
    populationChanged: boolean;
    now: Date;
  }): Promise<string> {
    const row = await this.db
      .insertInto('result_reviews')
      .values({
        organization_id: values.organizationId,
        exam_id: values.examId,
        attempt_id: values.attemptId,
        result_id: values.resultId,
        reviewer_id: values.reviewerId,
        decision: values.decision,
        reason: values.reason,
        previous_status: values.previousStatus,
        new_status: values.newStatus,
        population_changed: values.populationChanged,
        created_at: values.now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  // --- publication -----------------------------------------------------------------------------

  async scopeCounts(
    examId: string,
    scope: PublicationScope,
    categoryIds: readonly string[],
  ): Promise<ScopeCountsRow> {
    const result = await sql<ScopeCountsRow>`
      with ${classified(examId)}
      select
        count(*)::int as "total",
        count(*) filter (where review_state = 'PENDING_EVALUATION')::int as "pendingEvaluation",
        count(*) filter (where review_state = 'PENDING_REVIEW')::int as "pendingReview",
        count(*) filter (where review_state in ${PUBLISHABLE}
                           and result_status = 'PROVISIONAL')::int as "toPublish",
        count(*) filter (where review_state = 'PUBLISHED')::int as "alreadyPublished",
        count(*) filter (where review_state = 'WITHHELD')::int as "withheld",
        count(*) filter (where review_state = 'DISQUALIFIED')::int as "disqualified"
      from classified
      where ${inScope(scope, categoryIds)}
    `.execute(this.db);
    return (
      result.rows[0] ?? {
        total: 0,
        pendingEvaluation: 0,
        pendingReview: 0,
        toPublish: 0,
        alreadyPublished: 0,
        withheld: 0,
        disqualified: 0,
      }
    );
  }

  /** Categories of the exam's attempts (to validate a CATEGORY scope). */
  async examCategoryIds(examId: string): Promise<Set<string>> {
    const result = await sql<{ category_id: string }>`
      with ${classified(examId)}
      select distinct category_id from classified where category_id is not null
    `.execute(this.db);
    return new Set(result.rows.map((row) => row.category_id));
  }

  async nextVersion(examId: string): Promise<number> {
    const result = await sql<{ next: number }>`
      select (coalesce(max(publication_version), 0) + 1)::int as next
      from result_publications where exam_id = ${examId}
    `.execute(this.db);
    return result.rows[0]?.next ?? 1;
  }

  async insertPublication(values: {
    organizationId: string;
    examId: string;
    scope: PublicationScope;
    categoryIds: readonly string[];
    status: 'SCHEDULED' | 'PROCESSING';
    scheduledAt: Date | null;
    requestedBy: string;
    now: Date;
  }): Promise<string> {
    const row = await this.db
      .insertInto('result_publications')
      .values({
        organization_id: values.organizationId,
        exam_id: values.examId,
        scope: values.scope,
        category_ids: [...values.categoryIds],
        status: values.status,
        scheduled_at: values.scheduledAt,
        requested_by: values.requestedBy,
        locked_at: values.status === 'PROCESSING' ? values.now : null,
        published_at: null,
        published_by: null,
        cancelled_by: null,
        cancelled_at: null,
        publication_version: null,
        failure_code: null,
        failure_message: null,
        leaderboard_version: null,
        leaderboard_message: null,
        created_at: values.now,
        updated_at: values.now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /**
   * Releases the scope's publishable results under `publicationId`. Items are inserted first
   * (`result_id` is unique, so a result is released once), then the results follow the items.
   */
  async releaseResults(values: {
    publicationId: string;
    organizationId: string;
    examId: string;
    scope: PublicationScope;
    categoryIds: readonly string[];
    userId: string | null;
    now: Date;
  }): Promise<number> {
    await sql`
      with ${classified(values.examId)}
      insert into result_publication_items
        (publication_id, result_id, organization_id, exam_id, attempt_id, student_id, published_at)
      select ${values.publicationId}, result_id, ${values.organizationId}, ${values.examId},
             attempt_id, student_id, ${values.now}
      from classified
      where review_state in ${PUBLISHABLE} and result_status = 'PROVISIONAL'
        and ${inScope(values.scope, values.categoryIds)}
      on conflict (result_id) do nothing
    `.execute(this.db);
    const updated = await sql`
      update results r
      set status = 'PUBLISHED', published_at = ${values.now}, published_by = ${values.userId},
          publication_id = ${values.publicationId}
      from result_publication_items i
      where i.publication_id = ${values.publicationId} and i.result_id = r.id
        and r.status = 'PROVISIONAL'
    `.execute(this.db);
    return Number(updated.numAffectedRows ?? 0);
  }

  async markPublished(values: {
    publicationId: string;
    version: number;
    userId: string | null;
    counts: { eligible: number; published: number; withheld: number; disqualified: number };
    now: Date;
  }): Promise<void> {
    await this.db
      .updateTable('result_publications')
      .set({
        status: 'PUBLISHED',
        publication_version: values.version,
        published_at: values.now,
        published_by: values.userId,
        eligible_count: values.counts.eligible,
        published_count: values.counts.published,
        withheld_count: values.counts.withheld,
        disqualified_count: values.counts.disqualified,
        failure_code: null,
        failure_message: null,
        updated_at: values.now,
      })
      .where('id', '=', values.publicationId)
      .execute();
  }

  async markFailed(publicationId: string, code: string, message: string, now: Date) {
    await this.db
      .updateTable('result_publications')
      .set({
        status: 'FAILED',
        failure_code: code,
        failure_message: message.slice(0, 500),
        updated_at: now,
      })
      .where('id', '=', publicationId)
      .execute();
  }

  async cancelScheduled(examId: string, userId: string, now: Date) {
    return this.db
      .updateTable('result_publications')
      .set({ status: 'CANCELLED', cancelled_by: userId, cancelled_at: now, updated_at: now })
      .where('exam_id', '=', examId)
      .where('status', '=', 'SCHEDULED')
      .returning(['id', 'scheduled_at', 'scope', 'category_ids'])
      .executeTakeFirst();
  }

  async setLeaderboardStep(
    publicationId: string,
    step: {
      status: 'PUBLISHED' | 'SKIPPED' | 'FAILED';
      version: number | null;
      message: string | null;
    },
    now: Date,
  ) {
    await this.db
      .updateTable('result_publications')
      .set({
        leaderboard_status: step.status,
        leaderboard_version: step.version,
        leaderboard_message: step.message?.slice(0, 500) ?? null,
        updated_at: now,
      })
      .where('id', '=', publicationId)
      .execute();
  }

  private publicationColumns() {
    return [
      'id',
      'organization_id',
      'exam_id',
      'publication_version',
      'scope',
      'category_ids',
      'status',
      'scheduled_at',
      'published_at',
      'requested_by',
      'published_by',
      'eligible_count',
      'published_count',
      'withheld_count',
      'disqualified_count',
      'failure_code',
      'failure_message',
      'leaderboard_status',
      'leaderboard_version',
      'leaderboard_message',
      'created_at',
    ] as const;
  }

  async publication(publicationId: string): Promise<PublicationRow | undefined> {
    return this.db
      .selectFrom('result_publications')
      .select(this.publicationColumns())
      .where('id', '=', publicationId)
      .executeTakeFirst();
  }

  async publications(examId: string, limit = 20): Promise<PublicationRow[]> {
    return this.db
      .selectFrom('result_publications')
      .select(this.publicationColumns())
      .where('exam_id', '=', examId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute();
  }

  async scheduledOf(examId: string): Promise<PublicationRow | undefined> {
    return this.db
      .selectFrom('result_publications')
      .select(this.publicationColumns())
      .where('exam_id', '=', examId)
      .where('status', '=', 'SCHEDULED')
      .executeTakeFirst();
  }

  async latestPublished(examId: string): Promise<PublicationRow | undefined> {
    return this.db
      .selectFrom('result_publications')
      .select(this.publicationColumns())
      .where('exam_id', '=', examId)
      .where('status', '=', 'PUBLISHED')
      .orderBy('publication_version', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** The oldest due schedule, locked for this transaction (skip locked: safe on N instances). */
  async claimDue(now: Date): Promise<PublicationRow | undefined> {
    const result = await sql<{ id: string }>`
      select id from result_publications
      where status = 'SCHEDULED' and scheduled_at <= ${now}
      order by scheduled_at, id
      limit 1
      for update skip locked
    `.execute(this.db);
    const id = result.rows[0]?.id;
    return id ? this.publication(id) : undefined;
  }

  async notificationCounts(publicationIds: readonly string[]) {
    if (publicationIds.length === 0) return new Map<string, { sent: number; pending: number }>();
    const result = await sql<{ publication_id: string; sent: number; pending: number }>`
      select publication_id,
             count(*) filter (where notified_at is not null)::int as sent,
             count(*) filter (where notified_at is null)::int as pending
      from result_publication_items
      where publication_id = any(${sql.val([...publicationIds])}::uuid[])
      group by publication_id
    `.execute(this.db);
    return new Map(
      result.rows.map((row) => [row.publication_id, { sent: row.sent, pending: row.pending }]),
    );
  }

  // --- notifications ---------------------------------------------------------------------------

  async itemsToNotify(limit: number, maxAttempts: number) {
    const result = await sql<{ publication_id: string; result_id: string }>`
      select i.publication_id, i.result_id
      from result_publication_items i
      join result_publications p on p.id = i.publication_id and p.status = 'PUBLISHED'
      where i.notified_at is null and i.notify_attempts < ${maxAttempts}
      order by i.published_at, i.result_id
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  /** One item with everything its notification needs, locked (skip locked) for this transaction. */
  async lockItemForNotification(resultId: string) {
    const result = await sql<{
      result_id: string;
      attempt_id: string;
      organization_id: string;
      student_id: string;
      email: string;
      student_name: string;
      exam_title: string;
      level_name: string;
      school_name: string | null;
      starts_at: Date | null;
      marks_obtained: string;
      percentage: string;
    }>`
      select i.result_id, i.attempt_id, i.organization_id, i.student_id, u.email,
             sp.full_name as student_name, e.title as exam_title, l.name as level_name,
             s.name as school_name, e.starts_at, r.marks_obtained, r.percentage
      from result_publication_items i
      join results r on r.id = i.result_id
      join users u on u.id = i.student_id
      join student_profiles sp on sp.user_id = i.student_id
      join exams e on e.id = i.exam_id
      join exam_levels l on l.id = e.exam_level_id
      left join schools s on s.id = sp.school_id
      where i.result_id = ${resultId} and i.notified_at is null
      for update of i skip locked
    `.execute(this.db);
    return result.rows[0];
  }

  async markNotified(resultId: string, now: Date) {
    await sql`
      update result_publication_items set notified_at = ${now} where result_id = ${resultId}
    `.execute(this.db);
  }

  async notifyFailed(resultId: string) {
    await sql`
      update result_publication_items set notify_attempts = notify_attempts + 1
      where result_id = ${resultId}
    `.execute(this.db);
  }
}
