import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  type AttemptReview,
  FLAG_SEVERITIES,
  LEADERBOARD_STEP_STATUSES,
  type Publication,
  PUBLICATION_SCOPES,
  PUBLICATION_STATUSES,
  type PublicationReadiness,
  type PublicationStatusView,
  type PublicationSummary,
  QUALIFICATION_STATUSES,
  REVIEW_DECISIONS,
  REVIEW_STAGES,
  REVIEW_STATUSES,
  type ReviewDecisionResult,
  type ReviewItem,
  type ReviewList,
  type ReviewOptions,
  type ReviewSummary,
} from '@/types/result-review';

/*
 * Strict readers for docs/result-review-api.md. A missing count, status or decision is a broken
 * response and becomes an ApiError: nothing is defaulted or recalculated in the browser.
 */

/** A finite number (scores may be decimals; a negative-marking score may be below zero). */
function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

const nullable = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

const ids = (value: unknown): string[] => list(value).map(text);

const PASS_FAIL = ['PASS', 'FAIL'] as const;
const SUMMARY_STATUSES = PUBLICATION_STATUSES.filter(
  (status): status is Exclude<(typeof PUBLICATION_STATUSES)[number], 'NOT_PUBLISHED'> =>
    status !== 'NOT_PUBLISHED',
);

function readPublicationSummary(value: unknown): PublicationSummary {
  const raw = record(value);
  return {
    publicationId: text(raw.publicationId),
    status: oneOf(raw.status, SUMMARY_STATUSES),
    scope: oneOf(raw.scope, PUBLICATION_SCOPES),
    categoryIds: ids(raw.categoryIds),
    publicationVersion: nullable(raw.publicationVersion, count),
    scheduledAt: nullableText(raw.scheduledAt),
    publishedAt: nullableText(raw.publishedAt),
  };
}

export function parseReviewSummary(payload: unknown): ReviewSummary {
  return parseEnvelope(payload, 'result review summary', (data) => {
    const raw = record(data);
    const stats = record(raw.statistics);
    return {
      examId: text(raw.examId),
      examTitle: text(raw.examTitle),
      examLevel: text(raw.examLevel),
      levelName: text(raw.levelName),
      examCycle: nullableText(raw.examCycle),
      totalAttempts: count(raw.totalAttempts),
      evaluatedAttempts: count(raw.evaluatedAttempts),
      pendingEvaluation: count(raw.pendingEvaluation),
      eligibleResults: count(raw.eligibleResults),
      publishedResults: count(raw.publishedResults),
      flaggedAttempts: count(raw.flaggedAttempts),
      pendingReview: count(raw.pendingReview),
      withheldAttempts: count(raw.withheldAttempts),
      disqualifiedAttempts: count(raw.disqualifiedAttempts),
      statistics: {
        passCount: count(stats.passCount),
        failCount: count(stats.failCount),
        passPercentage: nullable(stats.passPercentage, amount),
        averageScore: nullable(stats.averageScore, amount),
        highestScore: nullable(stats.highestScore, amount),
        lowestScore: nullable(stats.lowestScore, amount),
      },
      scoreDistribution: list(raw.scoreDistribution).map((value) => {
        const band = record(value);
        return { range: text(band.range), count: count(band.count) };
      }),
      stage: oneOf(raw.stage, REVIEW_STAGES),
      latestPublication: nullable(raw.latestPublication, readPublicationSummary),
    };
  });
}

function readItem(value: unknown): ReviewItem {
  const raw = record(value);
  return {
    attemptId: text(raw.attemptId),
    resultId: nullableText(raw.resultId),
    studentId: text(raw.studentId),
    studentName: text(raw.studentName),
    schoolId: nullableText(raw.schoolId),
    schoolName: nullableText(raw.schoolName),
    categoryId: nullableText(raw.categoryId),
    category: nullableText(raw.category),
    score: nullable(raw.score, amount),
    maximumMarks: nullable(raw.maximumMarks, amount),
    percentage: nullable(raw.percentage, amount),
    result: nullable(raw.result, (v) => oneOf(v, PASS_FAIL)),
    qualificationStatus: nullable(raw.qualificationStatus, (v) => oneOf(v, QUALIFICATION_STATUSES)),
    reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
    proctoringFlags: count(raw.proctoringFlags),
    highestSeverity: nullable(raw.highestSeverity, (v) => oneOf(v, FLAG_SEVERITIES)),
    needsReview: bool(raw.needsReview),
    submittedAt: nullableText(raw.submittedAt),
  };
}

export function parseReviewList(payload: unknown): ReviewList {
  return parseEnvelope(payload, 'result review list', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(readItem), pagination: pageMeta(raw.pagination) };
  });
}

export function parseReviewOptions(payload: unknown): ReviewOptions {
  return parseEnvelope(payload, 'result review options', (data) => {
    const raw = record(data);
    const option = (value: unknown) => {
      const row = record(value);
      return { id: text(row.id), name: text(row.name), count: count(row.count) };
    };
    return { categories: list(raw.categories).map(option), schools: list(raw.schools).map(option) };
  });
}

export function parseAttemptReview(payload: unknown): AttemptReview {
  return parseEnvelope(payload, 'attempt review', (data) => {
    const raw = record(data);
    const exam = record(raw.exam);
    const student = record(raw.student);
    const attempt = record(raw.attempt);
    const proctoring = record(raw.proctoring);
    return {
      attemptId: text(raw.attemptId),
      resultId: nullableText(raw.resultId),
      exam: {
        examId: text(exam.examId),
        title: text(exam.title),
        level: text(exam.level),
        levelName: text(exam.levelName),
      },
      student: {
        studentId: text(student.studentId),
        name: text(student.name),
        email: nullableText(student.email),
        schoolName: nullableText(student.schoolName),
        category: nullableText(student.category),
      },
      attempt: {
        attemptNumber: count(attempt.attemptNumber),
        status: text(attempt.status),
        startedAt: text(attempt.startedAt),
        submittedAt: nullableText(attempt.submittedAt),
        submissionType: nullableText(attempt.submissionType),
      },
      result: nullable(raw.result, (value) => {
        const result = record(value);
        return {
          score: amount(result.score),
          maximumMarks: amount(result.maximumMarks),
          percentage: amount(result.percentage),
          result: oneOf(result.result, PASS_FAIL),
          qualificationStatus: oneOf(result.qualificationStatus, QUALIFICATION_STATUSES),
          nextLevel: nullableText(result.nextLevel),
          evaluationVersion: count(result.evaluationVersion),
          evaluatedAt: text(result.evaluatedAt),
          resultStatus: oneOf(result.resultStatus, [
            'PROVISIONAL',
            'PUBLISHED',
            'WITHHELD',
          ] as const),
          publishedAt: nullableText(result.publishedAt),
          sections: list(result.sections).map((section) => {
            const row = record(section);
            return {
              position: count(row.position),
              name: text(row.name),
              score: amount(row.score),
              maximumMarks: amount(row.maximumMarks),
              percentage: amount(row.percentage),
              correct: count(row.correct),
              incorrect: count(row.incorrect),
              unanswered: count(row.unanswered),
            };
          }),
        };
      }),
      evaluationStatus: oneOf(raw.evaluationStatus, [
        'PENDING',
        'COMPLETED',
        'FAILED',
        'NOT_APPLICABLE',
      ] as const),
      reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
      allowedDecisions: list(raw.allowedDecisions).map((v) => oneOf(v, REVIEW_DECISIONS)),
      proctoring: {
        flagCount: count(proctoring.flagCount),
        needsReview: bool(proctoring.needsReview),
        flaggedByRules: bool(proctoring.flaggedByRules),
        flaggedAt: nullableText(proctoring.flaggedAt),
        integrityScore: nullable(proctoring.integrityScore, amount),
        highestSeverity: nullable(proctoring.highestSeverity, (v) => oneOf(v, FLAG_SEVERITIES)),
        countsByType: list(proctoring.countsByType).map((value) => {
          const row = record(value);
          return { type: text(row.type), count: count(row.count) };
        }),
        flags: list(proctoring.flags).map((value) => {
          const row = record(value);
          return {
            eventId: text(row.eventId),
            type: text(row.type),
            severity: oneOf(row.severity, FLAG_SEVERITIES),
            occurredAt: text(row.occurredAt),
          };
        }),
        flagsTruncated: bool(proctoring.flagsTruncated),
        evidenceAvailable: bool(proctoring.evidenceAvailable),
      },
      history: list(raw.history).map((value) => {
        const row = record(value);
        return {
          reviewId: text(row.reviewId),
          decision: oneOf(row.decision, REVIEW_DECISIONS),
          reason: nullableText(row.reason),
          previousStatus: text(row.previousStatus),
          newStatus: text(row.newStatus),
          reviewerId: text(row.reviewerId),
          reviewerName: nullableText(row.reviewerName),
          createdAt: text(row.createdAt),
        };
      }),
    };
  });
}

export function parseDecisionResult(payload: unknown): ReviewDecisionResult {
  return parseEnvelope(payload, 'review decision', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      reviewId: text(raw.reviewId),
      decision: oneOf(raw.decision, REVIEW_DECISIONS),
      previousStatus: oneOf(raw.previousStatus, REVIEW_STATUSES),
      reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
      allowedDecisions: list(raw.allowedDecisions).map((v) => oneOf(v, REVIEW_DECISIONS)),
      rankingRecalculationQueued: bool(raw.rankingRecalculationQueued),
      reviewedAt: text(raw.reviewedAt),
    };
  });
}

export function parseReadiness(payload: unknown): PublicationReadiness {
  return parseEnvelope(payload, 'publication readiness', (data) => {
    const raw = record(data);
    const counts = record(raw.counts);
    return {
      examId: text(raw.examId),
      scope: oneOf(raw.scope, PUBLICATION_SCOPES),
      categoryIds: ids(raw.categoryIds),
      ready: bool(raw.ready),
      blockers: list(raw.blockers).map(text),
      counts: {
        total: count(counts.total),
        pendingEvaluation: count(counts.pendingEvaluation),
        pendingReview: count(counts.pendingReview),
        toPublish: count(counts.toPublish),
        alreadyPublished: count(counts.alreadyPublished),
        withheld: count(counts.withheld),
        disqualified: count(counts.disqualified),
      },
      scheduled: nullable(raw.scheduled, readPublicationSummary),
    };
  });
}

function readPublication(value: unknown): Publication {
  const raw = record(value);
  const leaderboard = record(raw.leaderboard);
  const notifications = record(raw.notifications);
  return {
    publicationId: nullableText(raw.publicationId),
    examId: text(raw.examId),
    status: oneOf(raw.status, PUBLICATION_STATUSES),
    scope: nullable(raw.scope, (v) => oneOf(v, PUBLICATION_SCOPES)),
    categoryIds: ids(raw.categoryIds),
    scheduledAt: nullableText(raw.scheduledAt),
    publishedAt: nullableText(raw.publishedAt),
    publicationVersion: nullable(raw.publicationVersion, count),
    eligibleCount: count(raw.eligibleCount),
    publishedCount: count(raw.publishedCount),
    withheldCount: count(raw.withheldCount),
    disqualifiedCount: count(raw.disqualifiedCount),
    failure: nullable(raw.failure, (v) => {
      const failure = record(v);
      return { code: text(failure.code), message: text(failure.message) };
    }),
    leaderboard: {
      status: oneOf(leaderboard.status, LEADERBOARD_STEP_STATUSES),
      rankingVersion: nullable(leaderboard.rankingVersion, count),
      message: nullableText(leaderboard.message),
    },
    notifications: { sent: count(notifications.sent), pending: count(notifications.pending) },
    alreadyPublished: bool(raw.alreadyPublished),
  };
}

export function parsePublication(payload: unknown): Publication {
  return parseEnvelope(payload, 'result publication', readPublication);
}

export function parsePublicationStatus(payload: unknown): PublicationStatusView {
  return parseEnvelope(payload, 'publication status', (data) => {
    const raw = record(data);
    const totals = record(raw.totals);
    return {
      examId: text(raw.examId),
      current: readPublication(raw.current),
      scheduled: nullable(raw.scheduled, readPublication),
      history: list(raw.history).map(readPublication),
      totals: {
        eligibleCount: count(totals.eligibleCount),
        publishedCount: count(totals.publishedCount),
        withheldCount: count(totals.withheldCount),
        disqualifiedCount: count(totals.disqualifiedCount),
      },
    };
  });
}
