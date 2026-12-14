import type { Kysely } from 'kysely';

import { AppError, isAppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
import { examCycleOf } from '../certificates/index.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import {
  type ClassifiedRow,
  type ExamFacts,
  type PublicationRow,
  ResultReviewRepository,
  type ScopeCountsRow,
} from './result-review.repository.js';
import {
  allowedDecisions,
  DECISION_RESULT,
  excludedFromPopulation,
  NOTIFY_BATCH,
  NOTIFY_MAX_ATTEMPTS,
  publicationMessage,
  resultStatusAfter,
  type ReviewStatus,
  scheduleProblem,
  scopeBlockers,
  SCORE_BANDS,
} from './result-review.rules.js';
import type {
  AttemptReviewDto,
  PublicationDto,
  PublicationStatusDto,
  PublishBody,
  ReadinessDto,
  ReadinessQuery,
  ReviewDecisionBody,
  ReviewItemDto,
  ReviewListQuery,
  ReviewSummaryDto,
  ScheduleBody,
} from './result-review.schemas.js';
import type { PublicationScope } from './result-review.tables.js';

/**
 * Result review and publication (docs/result-review-api.md): exam-level review statistics, the
 * filtered review list, one attempt's result with its proctoring flags and review history, the
 * APPROVE / WITHHOLD / DISQUALIFY decision, and publication of the whole exam or of categories,
 * now or at a scheduled time.
 *
 * Publication runs in one transaction under the exam's row lock: it re-checks readiness, takes
 * the next version number and releases the scope's results. Everything after the commit
 * (leaderboard, next-level eligibility, improvement plans, certificates, notifications) is
 * idempotent and has its own retry, so it never undoes a publication.
 */

const FLAG_LIMIT = 200;
const SYSTEM_ACTOR = { type: 'system' as const, id: null };

export interface Logger {
  error(object: unknown, message: string): void;
  warn?(object: unknown, message: string): void;
}

/** The parts of the evaluation module this one relies on (docs/exam-evaluation-api.md). */
export interface EvaluationPort {
  publicationBlockers(db: DbExecutor, examId: string): Promise<string[]>;
  queueSystemRanking(
    db: DbExecutor,
    input: { organizationId: string; examId: string; requestedBy: string | null },
  ): Promise<boolean>;
  resultsPublished(examId: string): Promise<void>;
}

/** The leaderboard module's calculation and publication (docs/leaderboard-api.md). */
export interface LeaderboardPort {
  calculate(principal: Principal, examId: string): Promise<{ rankingVersion: number }>;
  publish(
    principal: Principal,
    examId: string,
    body: { rankingVersion: number; confirm: true },
  ): Promise<unknown>;
}

export interface ResultReviewDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly evaluation: EvaluationPort;
  readonly leaderboard?: LeaderboardPort;
  readonly logger?: Logger;
  /** Exam cycle of an exam (the academic year of its start). */
  readonly timeZone?: string;
  /** Web app base URL (no trailing slash), for the link in the result email. */
  readonly publicBaseUrl: string;
  /** Test seam: the clock. */
  readonly now?: () => Date;
}

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);
const num = (value: string | number | null | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

function itemOf(row: ClassifiedRow & { school_name: string | null; category_name: string | null }) {
  return {
    attemptId: row.attempt_id,
    resultId: row.result_id,
    studentId: row.student_id,
    studentName: row.student_name,
    schoolId: row.school_id,
    schoolName: row.school_name,
    categoryId: row.category_id,
    category: row.category_name,
    score: num(row.score),
    maximumMarks: num(row.maximum_marks),
    percentage: num(row.percentage),
    result: row.result,
    qualificationStatus: row.qualification_status,
    reviewStatus: row.review_state as ReviewStatus,
    proctoringFlags: row.flag_count,
    highestSeverity: row.critical_flags > 0 ? 'CRITICAL' : row.warning_flags > 0 ? 'WARNING' : null,
    needsReview: row.needs_review,
    submittedAt: iso(row.submitted_at),
  } satisfies ReviewItemDto;
}

function validationFailed(blockers: readonly string[]): AppError {
  return new AppError('PUBLISH_VALIDATION_FAILED', {
    message: blockers[0] ?? undefined,
    details: blockers.map((issue) => ({ field: 'readiness', issue })),
  });
}

export class ResultReviewService {
  constructor(private readonly deps: ResultReviewDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async audit(input: AuditInput): Promise<void> {
    try {
      await this.deps.audit.record(input);
    } catch (error) {
      this.deps.logger?.error({ err: error, action: input.action }, 'audit failed');
    }
  }

  /** The exam, when it belongs to the caller's organization; otherwise 404 (no existence leak). */
  private async examIn(principal: Principal, examId: string): Promise<ExamFacts> {
    const organizationId = requireTenant(principal).organizationId;
    const exam = await new ResultReviewRepository(this.deps.db).exam(examId);
    if (!exam || exam.organization_id !== organizationId) throw AppError.notFound('exam');
    return exam;
  }

  private async attemptIn(principal: Principal, attemptId: string): Promise<ExamFacts> {
    const repository = new ResultReviewRepository(this.deps.db);
    const attempt = await repository.attemptExam(attemptId);
    if (!attempt) throw AppError.notFound('attempt');
    const organizationId = requireTenant(principal).organizationId;
    const exam = await repository.exam(attempt.exam_id);
    if (!exam || exam.organization_id !== organizationId) throw AppError.notFound('attempt');
    return exam;
  }

  // ==========================================================================================
  // Dashboard and list
  // ==========================================================================================

  async summary(principal: Principal, examId: string): Promise<ReviewSummaryDto> {
    const exam = await this.examIn(principal, examId);
    const repository = new ResultReviewRepository(this.deps.db);
    const [counts, publications] = await Promise.all([
      repository.summary(examId),
      repository.publications(examId, 1),
    ]);
    const latest = publications[0];
    const scheduled =
      latest?.status === 'SCHEDULED' ? latest : await repository.scheduledOf(examId);
    const remaining = counts.eligible - counts.published;
    const stage: ReviewSummaryDto['stage'] = scheduled
      ? 'SCHEDULED'
      : counts.published > 0 && remaining === 0 && counts.pendingReview === 0
        ? 'PUBLISHED'
        : counts.published > 0
          ? 'PARTIALLY_PUBLISHED'
          : counts.evaluated === 0
            ? 'AWAITING_EVALUATION'
            : counts.pendingReview > 0 || counts.pendingEvaluation > 0
              ? 'IN_REVIEW'
              : 'READY_TO_PUBLISH';
    const decided = counts.passCount + counts.failCount;
    return {
      examId,
      examTitle: exam.title,
      examLevel: exam.level_code,
      levelName: exam.level_name,
      examCycle: examCycleOf(exam.starts_at, this.deps.timeZone),
      totalAttempts: counts.total,
      evaluatedAttempts: counts.evaluated,
      pendingEvaluation: counts.pendingEvaluation,
      eligibleResults: counts.eligible,
      publishedResults: counts.published,
      flaggedAttempts: counts.flagged,
      pendingReview: counts.pendingReview,
      withheldAttempts: counts.withheld,
      disqualifiedAttempts: counts.disqualified,
      statistics: {
        passCount: counts.passCount,
        failCount: counts.failCount,
        passPercentage:
          decided === 0 ? null : Math.round((counts.passCount / decided) * 10_000) / 100,
        averageScore: counts.averageScore,
        highestScore: counts.highestScore,
        lowestScore: counts.lowestScore,
      },
      scoreDistribution: SCORE_BANDS.map((band, index) => ({
        range: band.range,
        count: counts.bands[index] ?? 0,
      })),
      stage,
      latestPublication: latest ? this.publicationSummary(latest) : null,
    };
  }

  async list(principal: Principal, examId: string, query: ReviewListQuery) {
    await this.examIn(principal, examId);
    const repository = new ResultReviewRepository(this.deps.db);
    const rows = await repository.list(examId, query);
    const totalItems =
      rows.length > 0
        ? Number(rows[0]?.total_count ?? 0)
        : await repository.countOnly(examId, query);
    return {
      items: rows.map(itemOf),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.pageSize),
      },
    };
  }

  async options(principal: Principal, examId: string) {
    await this.examIn(principal, examId);
    return new ResultReviewRepository(this.deps.db).options(examId);
  }

  // ==========================================================================================
  // One attempt
  // ==========================================================================================

  async attemptReview(principal: Principal, attemptId: string): Promise<AttemptReviewDto> {
    const exam = await this.attemptIn(principal, attemptId);
    const repository = new ResultReviewRepository(this.deps.db);
    const row = await repository.classifiedAttempt(exam.id, attemptId);
    if (!row) {
      throw new AppError('RESULT_NOT_EVALUATED', {
        message: 'This attempt is not finished, so it has no result to review.',
      });
    }
    const [sections, flags, countsByType, history, jobStatus] = await Promise.all([
      row.evaluation_id ? repository.sections(row.evaluation_id) : Promise.resolve([]),
      repository.flags(attemptId, FLAG_LIMIT + 1),
      repository.flagCountsByType(attemptId),
      repository.history(attemptId),
      row.evaluation_id ? Promise.resolve(null) : repository.latestJobStatus(attemptId),
    ]);
    const status = row.review_state as ReviewStatus;
    const evaluationStatus: AttemptReviewDto['evaluationStatus'] =
      row.attempt_status === 'DISQUALIFIED'
        ? 'NOT_APPLICABLE'
        : row.evaluation_id
          ? 'COMPLETED'
          : jobStatus === 'FAILED'
            ? 'FAILED'
            : 'PENDING';
    // Viewing an attempt's proctoring record is audited like the proctoring review screens.
    await this.audit({
      action: 'result-review.attempt.viewed',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attemptId },
      metadata: { examId: exam.id, reviewStatus: status },
    });
    return {
      attemptId,
      resultId: row.result_id,
      exam: {
        examId: exam.id,
        title: exam.title,
        level: exam.level_code,
        levelName: exam.level_name,
      },
      student: {
        studentId: row.student_id,
        name: row.student_name,
        email: row.email,
        schoolName: row.school_name,
        category: row.category_name,
      },
      attempt: {
        attemptNumber: row.attempt_number,
        status: row.attempt_status,
        startedAt: row.started_at.toISOString(),
        submittedAt: iso(row.submitted_at),
        submissionType: row.submission_type,
      },
      result:
        row.evaluation_id && row.result_status && row.result && row.qualification_status
          ? {
              score: Number(row.score),
              maximumMarks: Number(row.maximum_marks),
              percentage: Number(row.percentage),
              result: row.result,
              qualificationStatus: row.qualification_status,
              nextLevel: row.qualification_status === 'QUALIFIED' ? row.next_level_code : null,
              evaluationVersion: row.evaluation_version ?? 1,
              evaluatedAt: (row.evaluated_at ?? new Date(0)).toISOString(),
              resultStatus: row.result_status,
              publishedAt: iso(row.published_at),
              sections: sections.map((section) => ({
                position: section.section_position,
                name: section.section_name,
                score: Number(section.score),
                maximumMarks: Number(section.maximum_marks),
                percentage: Number(section.percentage),
                correct: section.correct_count,
                incorrect: section.incorrect_count,
                unanswered: section.unanswered_count,
              })),
            }
          : null,
      evaluationStatus,
      reviewStatus: status,
      allowedDecisions: [...allowedDecisions(status)],
      proctoring: {
        flagCount: row.flag_count,
        needsReview: row.needs_review,
        flaggedByRules: row.proctoring_review_status === 'FLAGGED',
        flaggedAt: iso(row.flagged_at),
        integrityScore: num(row.integrity_score),
        highestSeverity:
          row.critical_flags > 0 ? 'CRITICAL' : row.warning_flags > 0 ? 'WARNING' : null,
        countsByType,
        flags: flags.slice(0, FLAG_LIMIT).map((flag) => ({
          eventId: flag.id,
          type: flag.event_type,
          severity: flag.severity,
          occurredAt: flag.occurred_at.toISOString(),
        })),
        flagsTruncated: flags.length > FLAG_LIMIT,
        evidenceAvailable: principal.permissions.includes('proctoring:read'),
      },
      history: history.map((entry) => ({
        reviewId: entry.id,
        decision: entry.decision,
        reason: entry.reason,
        previousStatus: entry.previous_status,
        newStatus: entry.new_status,
        reviewerId: entry.reviewer_id,
        reviewerName: entry.reviewer_name,
        createdAt: entry.created_at.toISOString(),
      })),
    };
  }

  /**
   * APPROVE, WITHHOLD or DISQUALIFY one attempt's result. Under the exam lock: the current status
   * must allow the decision; the result row keeps its scores and gets the decision; an immutable
   * review row is written; a change of the ranking population queues a ranking run.
   */
  async decide(principal: Principal, attemptId: string, body: ReviewDecisionBody) {
    const exam = await this.attemptIn(principal, attemptId);
    const now = this.now();
    const reason = body.reason?.trim() ? body.reason.trim() : null;
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ResultReviewRepository(trx);
      await repository.lockExam(exam.id);
      const row = await repository.classifiedAttempt(exam.id, attemptId);
      const current = (row?.review_state ?? 'PENDING_EVALUATION') as ReviewStatus;
      if (!row || current === 'PENDING_EVALUATION' || !row.result_id) {
        throw new AppError('RESULT_NOT_EVALUATED');
      }
      if (!allowedDecisions(current).includes(body.decision)) {
        throw new AppError('REVIEW_TRANSITION_NOT_ALLOWED', {
          message: `A ${current.replaceAll('_', ' ').toLowerCase()} result cannot be given the decision ${body.decision}.`,
          details: [
            {
              field: 'decision',
              issue: `Allowed now: ${allowedDecisions(current).join(', ') || 'none'}.`,
            },
          ],
        });
      }
      await repository.lockResult(attemptId);
      const next = DECISION_RESULT[body.decision];
      const populationChanged = excludedFromPopulation(current) !== excludedFromPopulation(next);
      await repository.applyDecision({
        resultId: row.result_id,
        reviewStatus: next,
        resultStatus: resultStatusAfter(body.decision),
        reason,
        userId: principal.userId,
        now,
      });
      const reviewId = await repository.insertReview({
        organizationId: exam.organization_id,
        examId: exam.id,
        attemptId,
        resultId: row.result_id,
        reviewerId: principal.userId,
        decision: body.decision,
        reason,
        previousStatus: current,
        newStatus: next,
        populationChanged,
        now,
      });
      const rankingQueued = populationChanged
        ? await this.deps.evaluation.queueSystemRanking(trx, {
            organizationId: exam.organization_id,
            examId: exam.id,
            requestedBy: principal.userId,
          })
        : false;
      return { reviewId, previous: current, next, populationChanged, rankingQueued };
    });
    await this.audit({
      action: 'result-review.decision.recorded',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attemptId },
      metadata: {
        examId: exam.id,
        reviewId: outcome.reviewId,
        decision: body.decision,
        previousStatus: outcome.previous,
        newStatus: outcome.next,
        reason,
        populationChanged: outcome.populationChanged,
      },
    });
    return {
      attemptId,
      reviewId: outcome.reviewId,
      decision: body.decision,
      previousStatus: outcome.previous,
      reviewStatus: outcome.next,
      allowedDecisions: [...allowedDecisions(outcome.next)],
      rankingRecalculationQueued: outcome.rankingQueued,
      reviewedAt: now.toISOString(),
    };
  }

  // ==========================================================================================
  // Publication
  // ==========================================================================================

  /** Rejects categories the exam has no attempts in (400). */
  private async checkCategories(
    examId: string,
    scope: PublicationScope,
    categoryIds: readonly string[],
  ): Promise<string[]> {
    if (scope === 'ALL') return [];
    const unique = [...new Set(categoryIds)];
    if (unique.length === 0) {
      throw AppError.validation([{ field: 'body.categoryIds', issue: 'Choose the categories.' }]);
    }
    const known = await new ResultReviewRepository(this.deps.db).examCategoryIds(examId);
    const unknown = unique.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw AppError.validation(
        unknown.map((id) => ({
          field: 'body.categoryIds',
          issue: `The exam has no attempts in category ${id}.`,
        })),
      );
    }
    return unique;
  }

  private async readinessIn(
    db: DbExecutor,
    examId: string,
    scope: PublicationScope,
    categoryIds: readonly string[],
  ): Promise<{ counts: ScopeCountsRow; blockers: string[] }> {
    const [counts, examBlockers] = await Promise.all([
      new ResultReviewRepository(db).scopeCounts(examId, scope, categoryIds),
      this.deps.evaluation.publicationBlockers(db, examId),
    ]);
    return { counts, blockers: scopeBlockers(counts, examBlockers) };
  }

  async readiness(
    principal: Principal,
    examId: string,
    query: ReadinessQuery,
  ): Promise<ReadinessDto> {
    await this.examIn(principal, examId);
    const categoryIds =
      query.scope === 'CATEGORY'
        ? await this.checkCategories(examId, 'CATEGORY', query.categoryIds)
        : [];
    const { counts, blockers } = await this.readinessIn(
      this.deps.db,
      examId,
      query.scope,
      categoryIds,
    );
    if (blockers.length === 0 && counts.toPublish === 0) {
      blockers.push('Every eligible result in this scope is already published.');
    }
    const scheduled = await new ResultReviewRepository(this.deps.db).scheduledOf(examId);
    return {
      examId,
      scope: query.scope,
      categoryIds,
      ready: blockers.length === 0,
      blockers,
      counts,
      scheduled: scheduled ? this.publicationSummary(scheduled) : null,
    };
  }

  /**
   * `POST …/results/publish`. With a future `publishAt` it schedules (as
   * `POST …/publication-schedule`); otherwise it publishes now. Publishing when nothing in the
   * scope is left to publish answers the latest publication with `alreadyPublished: true` and
   * creates no version (a repeated request is harmless).
   */
  async publish(principal: Principal, examId: string, body: PublishBody): Promise<PublicationDto> {
    const scope: PublicationScope = body.scope ?? 'ALL';
    if (body.publishAt) {
      return this.schedule(principal, examId, {
        scope,
        categoryIds: body.categoryIds,
        publishAt: body.publishAt,
      });
    }
    const exam = await this.examIn(principal, examId);
    const categoryIds = await this.checkCategories(examId, scope, body.categoryIds ?? []);
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ResultReviewRepository(trx);
      // The lock keeps review decisions, re-evaluations and other publications out until commit.
      await repository.lockExam(examId);
      const { counts, blockers } = await this.readinessIn(trx, examId, scope, categoryIds);
      if (blockers.length > 0) return { kind: 'blocked' as const, blockers };
      if (counts.toPublish === 0) return { kind: 'nothing' as const };
      const publicationId = await repository.insertPublication({
        organizationId: exam.organization_id,
        examId,
        scope,
        categoryIds,
        status: 'PROCESSING',
        scheduledAt: null,
        requestedBy: principal.userId,
        now,
      });
      const published = await this.release(repository, {
        publicationId,
        organizationId: exam.organization_id,
        examId,
        scope,
        categoryIds,
        userId: principal.userId,
        counts,
        now,
      });
      return { kind: 'published' as const, publicationId, published };
    });

    if (outcome.kind === 'blocked') {
      await this.audit({
        action: 'result-publication.refused',
        outcome: 'failure',
        resource: { type: 'exam', id: examId },
        metadata: { scope, categoryIds, blockers: outcome.blockers },
      });
      throw validationFailed(outcome.blockers);
    }
    const repository = new ResultReviewRepository(this.deps.db);
    if (outcome.kind === 'nothing') {
      const latest = await repository.latestPublished(examId);
      return {
        ...(latest ? await this.publicationDto(latest) : this.emptyPublication(examId)),
        alreadyPublished: true,
        published: 0,
      };
    }
    await this.afterPublished(outcome.publicationId, principal);
    const row = await repository.publication(outcome.publicationId);
    if (!row) throw new Error('publication disappeared after commit');
    return this.publicationDto(row);
  }

  /** Releases the scope and marks the publication PUBLISHED with the next version. */
  private async release(
    repository: ResultReviewRepository,
    input: {
      publicationId: string;
      organizationId: string;
      examId: string;
      scope: PublicationScope;
      categoryIds: readonly string[];
      userId: string | null;
      counts: ScopeCountsRow;
      now: Date;
    },
  ): Promise<number> {
    const version = await repository.nextVersion(input.examId);
    const published = await repository.releaseResults(input);
    await repository.markPublished({
      publicationId: input.publicationId,
      version,
      userId: input.userId,
      counts: {
        eligible: input.counts.toPublish + input.counts.alreadyPublished,
        published,
        withheld: input.counts.withheld,
        disqualified: input.counts.disqualified,
      },
      now: input.now,
    });
    return published;
  }

  /**
   * After a publication committed: audit, then the downstream steps. Next-level eligibility,
   * improvement plans and caches come from the evaluation module; certificates follow published
   * results through their own sweep; notifications are sent by the notification job.
   */
  private async afterPublished(publicationId: string, principal: Principal | null): Promise<void> {
    const repository = new ResultReviewRepository(this.deps.db);
    const row = await repository.publication(publicationId);
    if (!row) return;
    await this.audit({
      action: 'result-publication.published',
      outcome: 'success',
      resource: { type: 'exam', id: row.exam_id },
      ...(principal ? {} : { actor: SYSTEM_ACTOR }),
      metadata: {
        publicationId,
        publicationVersion: row.publication_version,
        scope: row.scope,
        categoryIds: row.category_ids,
        scheduled: row.scheduled_at !== null,
        published: row.published_count,
        withheld: row.withheld_count,
        disqualified: row.disqualified_count,
      },
    });
    await this.deps.evaluation.resultsPublished(row.exam_id);
    await this.updateLeaderboard(row, principal);
  }

  /** Calculates and publishes a new leaderboard version; records how it went on the publication. */
  private async updateLeaderboard(row: PublicationRow, principal: Principal | null) {
    const repository = new ResultReviewRepository(this.deps.db);
    const leaderboard = this.deps.leaderboard;
    const actor = principal ?? this.actingFor(row);
    if (!leaderboard || !actor) {
      await repository.setLeaderboardStep(
        row.id,
        { status: 'SKIPPED', version: null, message: 'No administrator to act for.' },
        this.now(),
      );
      return;
    }
    try {
      const calculation = await leaderboard.calculate(actor, row.exam_id);
      await leaderboard.publish(actor, row.exam_id, {
        rankingVersion: calculation.rankingVersion,
        confirm: true,
      });
      await repository.setLeaderboardStep(
        row.id,
        { status: 'PUBLISHED', version: calculation.rankingVersion, message: null },
        this.now(),
      );
    } catch (error) {
      const skipped =
        isAppError(error) &&
        (error.code === 'LEADERBOARD_CYCLE_UNKNOWN' || error.code === 'LEADERBOARD_NO_RESULTS');
      if (!skipped) {
        this.deps.logger?.error(
          { err: error, examId: row.exam_id, publicationId: row.id },
          'leaderboard update after publication failed',
        );
      }
      await repository
        .setLeaderboardStep(
          row.id,
          {
            status: skipped ? 'SKIPPED' : 'FAILED',
            version: null,
            message: isAppError(error)
              ? error.message
              : 'The leaderboard could not be updated. Calculate and publish it from the leaderboard page.',
          },
          this.now(),
        )
        .catch(() => undefined);
    }
  }

  /** A scheduled publication acts for the admin who scheduled it (their organization only). */
  private actingFor(row: PublicationRow): Principal | null {
    if (!row.requested_by) return null;
    return {
      userId: row.requested_by,
      sessionId: `result-publication:${row.id}`,
      roles: [],
      permissions: [],
      tenant: { organizationId: row.organization_id },
      expiresAt: new Date(this.now().getTime() + 3_600_000),
    };
  }

  /**
   * Creates the exam's (single) publication schedule. Readiness is checked now and again when it
   * runs: the conditions may change in between.
   */
  async schedule(
    principal: Principal,
    examId: string,
    body: ScheduleBody,
  ): Promise<PublicationDto> {
    const exam = await this.examIn(principal, examId);
    const now = this.now();
    const publishAt = new Date(body.publishAt);
    const problem = scheduleProblem(publishAt, now);
    if (problem) throw AppError.validation([{ field: 'body.publishAt', issue: problem }]);
    const categoryIds = await this.checkCategories(examId, body.scope, body.categoryIds ?? []);
    let publicationId: string;
    try {
      publicationId = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ResultReviewRepository(trx);
        await repository.lockExam(examId);
        if (await repository.scheduledOf(examId))
          throw new AppError('PUBLICATION_ALREADY_SCHEDULED');
        const { counts, blockers } = await this.readinessIn(trx, examId, body.scope, categoryIds);
        if (blockers.length > 0) throw validationFailed(blockers);
        if (counts.toPublish === 0) {
          throw validationFailed(['Every eligible result in this scope is already published.']);
        }
        return repository.insertPublication({
          organizationId: exam.organization_id,
          examId,
          scope: body.scope,
          categoryIds,
          status: 'SCHEDULED',
          scheduledAt: publishAt,
          requestedBy: principal.userId,
          now,
        });
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === 'result_publications_one_scheduled') {
        throw new AppError('PUBLICATION_ALREADY_SCHEDULED');
      }
      throw error;
    }
    await this.audit({
      action: 'result-publication.scheduled',
      outcome: 'success',
      resource: { type: 'exam', id: examId },
      metadata: {
        publicationId,
        scope: body.scope,
        categoryIds,
        scheduledAt: publishAt.toISOString(),
      },
    });
    const row = await new ResultReviewRepository(this.deps.db).publication(publicationId);
    if (!row) throw new Error('publication disappeared after commit');
    return this.publicationDto(row);
  }

  async cancelSchedule(principal: Principal, examId: string): Promise<PublicationDto> {
    await this.examIn(principal, examId);
    const repository = new ResultReviewRepository(this.deps.db);
    const cancelled = await repository.cancelScheduled(examId, principal.userId, this.now());
    if (!cancelled) throw new AppError('PUBLICATION_NOT_SCHEDULED');
    await this.audit({
      action: 'result-publication.schedule-cancelled',
      outcome: 'success',
      resource: { type: 'exam', id: examId },
      metadata: {
        publicationId: cancelled.id,
        scope: cancelled.scope,
        categoryIds: cancelled.category_ids,
        scheduledAt: iso(cancelled.scheduled_at),
      },
    });
    const row = await repository.publication(cancelled.id);
    if (!row) throw new Error('publication disappeared after commit');
    return this.publicationDto(row);
  }

  async publicationStatus(principal: Principal, examId: string): Promise<PublicationStatusDto> {
    await this.examIn(principal, examId);
    const repository = new ResultReviewRepository(this.deps.db);
    const [history, summary] = await Promise.all([
      repository.publications(examId, 20),
      repository.summary(examId),
    ]);
    const notifications = await repository.notificationCounts(history.map((row) => row.id));
    const dtos = history.map((row) =>
      this.toPublicationDto(row, notifications.get(row.id) ?? { sent: 0, pending: 0 }),
    );
    const scheduled = dtos.find((dto) => dto.status === 'SCHEDULED') ?? null;
    return {
      examId,
      current: dtos[0] ?? this.emptyPublication(examId),
      scheduled,
      history: dtos,
      totals: {
        eligibleCount: summary.eligible,
        publishedCount: summary.published,
        withheldCount: summary.withheld,
        disqualifiedCount: summary.disqualified,
      },
    };
  }

  // ==========================================================================================
  // Background jobs
  // ==========================================================================================

  /**
   * Runs the schedules that are due, one transaction each: the row is claimed with SKIP LOCKED
   * (safe on several instances) and stays SCHEDULED if the process dies mid-way. Readiness is
   * checked again at execution time; a refused schedule becomes FAILED with the reasons.
   */
  async processDueSchedules(max = 10): Promise<{ published: number; failed: number }> {
    let published = 0;
    let failed = 0;
    for (let index = 0; index < max; index += 1) {
      const now = this.now();
      const outcome = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ResultReviewRepository(trx);
        const due = await repository.claimDue(now);
        if (!due) return null;
        await repository.lockExam(due.exam_id);
        const { counts, blockers } = await this.readinessIn(
          trx,
          due.exam_id,
          due.scope,
          due.category_ids,
        );
        if (blockers.length > 0 || counts.toPublish === 0) {
          const reasons =
            blockers.length > 0
              ? blockers
              : ['Every eligible result in this scope was already published.'];
          await repository.markFailed(
            due.id,
            blockers.length > 0 ? 'PUBLISH_VALIDATION_FAILED' : 'NOTHING_TO_PUBLISH',
            reasons.join(' '),
            now,
          );
          return { kind: 'failed' as const, due, reasons };
        }
        await this.release(repository, {
          publicationId: due.id,
          organizationId: due.organization_id,
          examId: due.exam_id,
          scope: due.scope,
          categoryIds: due.category_ids,
          userId: due.requested_by,
          counts,
          now,
        });
        return { kind: 'published' as const, due };
      });
      if (!outcome) break;
      if (outcome.kind === 'failed') {
        failed += 1;
        await this.audit({
          action: 'result-publication.schedule-failed',
          outcome: 'failure',
          actor: SYSTEM_ACTOR,
          resource: { type: 'exam', id: outcome.due.exam_id },
          metadata: { publicationId: outcome.due.id, reasons: outcome.reasons },
        });
        this.deps.logger?.warn?.(
          { publicationId: outcome.due.id, examId: outcome.due.exam_id, reasons: outcome.reasons },
          'scheduled result publication refused at execution time',
        );
        continue;
      }
      published += 1;
      await this.afterPublished(outcome.due.id, null).catch((error: unknown) => {
        this.deps.logger?.error(
          { err: error, publicationId: outcome.due.id },
          'post-publication failed',
        );
      });
    }
    return { published, failed };
  }

  /**
   * Sends the "result published" notifications: one in-app message and one EXAM_RESULT email
   * (when the student has not opted out and a template is active) per published result. Each
   * result is handled in its own transaction and marked notified in it, and the email carries an
   * idempotency key, so a retry or a second instance never sends twice.
   */
  async processNotifications(limit = NOTIFY_BATCH): Promise<{ sent: number; failed: number }> {
    const pending = await new ResultReviewRepository(this.deps.db).itemsToNotify(
      limit,
      NOTIFY_MAX_ATTEMPTS,
    );
    let sent = 0;
    let failed = 0;
    const emails = new EmailNotificationQueue();
    for (const item of pending) {
      try {
        const done = await withTransaction(this.deps.db, async (trx) => {
          const repository = new ResultReviewRepository(trx);
          const facts = await repository.lockItemForNotification(item.result_id);
          if (!facts) return false;
          const now = this.now();
          const link = `/app/student/exam-attempts/${encodeURIComponent(facts.attempt_id)}/result`;
          const text = publicationMessage(facts.level_name);
          await new NotificationPublisher(trx).notify({
            organizationId: facts.organization_id,
            userId: facts.student_id,
            category: 'RESULT',
            title: text.title,
            message: text.message,
            link,
          });
          await emails.enqueue(trx, {
            organizationId: facts.organization_id,
            eventType: 'EXAM_RESULT',
            recipient: { userId: facts.student_id, email: facts.email, name: facts.student_name },
            data: {
              studentName: facts.student_name,
              examName: facts.exam_title,
              examLevel: facts.level_name,
              examDate: facts.starts_at ? facts.starts_at.toISOString().slice(0, 10) : null,
              score: Number(facts.marks_obtained),
              percentage: `${String(Number(facts.percentage))}%`,
              resultUrl: `${this.deps.publicBaseUrl}${link}`,
              schoolName: facts.school_name,
            },
            reference: { module: 'results', id: facts.result_id },
            idempotencyKey: `EXAM_RESULT_PUBLISHED:${facts.result_id}`,
            now,
          });
          await repository.markNotified(item.result_id, now);
          return true;
        });
        if (done) sent += 1;
      } catch (error) {
        failed += 1;
        this.deps.logger?.error(
          { err: error, resultId: item.result_id },
          'result publication notification failed',
        );
        await new ResultReviewRepository(this.deps.db)
          .notifyFailed(item.result_id)
          .catch(() => undefined);
      }
    }
    return { sent, failed };
  }

  // ==========================================================================================
  // DTOs
  // ==========================================================================================

  private publicationSummary(row: PublicationRow) {
    return {
      publicationId: row.id,
      status: row.status,
      scope: row.scope,
      categoryIds: row.category_ids,
      publicationVersion: row.publication_version,
      scheduledAt: iso(row.scheduled_at),
      publishedAt: iso(row.published_at),
    };
  }

  private async publicationDto(row: PublicationRow): Promise<PublicationDto> {
    const counts = await new ResultReviewRepository(this.deps.db).notificationCounts([row.id]);
    return this.toPublicationDto(row, counts.get(row.id) ?? { sent: 0, pending: 0 });
  }

  private toPublicationDto(
    row: PublicationRow,
    notifications: { sent: number; pending: number },
  ): PublicationDto {
    return {
      publicationId: row.id,
      examId: row.exam_id,
      status: row.status,
      scope: row.scope,
      categoryIds: row.category_ids,
      scheduledAt: iso(row.scheduled_at),
      publishedAt: iso(row.published_at),
      publicationVersion: row.publication_version,
      eligibleCount: row.eligible_count,
      publishedCount: row.published_count,
      withheldCount: row.withheld_count,
      disqualifiedCount: row.disqualified_count,
      failure:
        row.failure_code !== null
          ? { code: row.failure_code, message: row.failure_message ?? '' }
          : null,
      leaderboard: {
        status: row.leaderboard_status,
        rankingVersion: row.leaderboard_version,
        message: row.leaderboard_message,
      },
      notifications,
      alreadyPublished: false,
      published: row.status === 'PUBLISHED' ? row.published_count : 0,
    };
  }

  private emptyPublication(examId: string): PublicationDto {
    return {
      publicationId: null,
      examId,
      status: 'NOT_PUBLISHED',
      scope: null,
      categoryIds: [],
      scheduledAt: null,
      publishedAt: null,
      publicationVersion: null,
      eligibleCount: 0,
      publishedCount: 0,
      withheldCount: 0,
      disqualifiedCount: 0,
      failure: null,
      leaderboard: { status: 'PENDING', rankingVersion: null, message: null },
      notifications: { sent: 0, pending: 0 },
      alreadyPublished: false,
      published: 0,
    };
  }
}
