import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  type EvaluationOverview,
  type FailedJob,
  type JobCounts,
  type PublishedResult,
  type QueueStats,
  type RankingState,
  type RankSet,
  type ReEvaluationResult,
  type ReEvaluationSummary,
  type SectionResult,
  type StudentResult,
} from '@/types/exam-evaluation';

/*
 * Strict readers for the evaluation responses (docs/exam-evaluation-api.md). A missing score,
 * status or id is a broken response and becomes an ApiError: a result is never guessed.
 */

const WAITING_STATUSES = ['PENDING', 'PROCESSING', 'FAILED'] as const;
const OUTCOMES = ['PASS', 'FAIL'] as const;
const QUALIFICATIONS = ['QUALIFIED', 'NOT_QUALIFIED'] as const;
const RANKING_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED'] as const;
const RE_EVALUATION_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
const SCOPES = ['ALL_ATTEMPTS', 'AFFECTED_QUESTIONS'] as const;

/** A non-negative finite number (marks and percentages can have decimals). */
function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ShapeError();
  return value;
}

function percentage(value: unknown): number {
  const number = amount(value);
  if (number > 100) throw new ShapeError();
  return number;
}

function optionalAmount(value: unknown): number | null {
  return value === null || value === undefined ? null : amount(value);
}

function optionalCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

/** A rank is a positive whole number or null (no ranking yet for that group). */
function rank(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = count(value);
  if (number < 1) throw new ShapeError();
  return number;
}

function rankSet(value: unknown): RankSet {
  const raw = record(value ?? {});
  return {
    overall: rank(raw.overall),
    category: rank(raw.category),
    school: rank(raw.school),
  };
}

function section(value: unknown): SectionResult {
  const raw = record(value);
  return {
    sectionId: text(raw.sectionId),
    name: text(raw.name),
    score: amount(raw.score),
    maximumMarks: amount(raw.maximumMarks),
    percentage: percentage(raw.percentage),
    correct: count(raw.correct),
    incorrect: count(raw.incorrect),
    unanswered: count(raw.unanswered),
  };
}

export function parseStudentResult(payload: unknown): StudentResult {
  return parseEnvelope(payload, 'exam result', (data): StudentResult => {
    const raw = record(data);
    const status = text(raw.evaluationStatus);
    if (status !== 'COMPLETED') {
      return {
        attemptId: text(raw.attemptId),
        evaluationStatus: oneOf(status, WAITING_STATUSES),
        message: text(raw.message),
      };
    }
    const result: PublishedResult = {
      attemptId: text(raw.attemptId),
      evaluationStatus: 'COMPLETED',
      result: oneOf(raw.result, OUTCOMES),
      qualificationStatus: oneOf(raw.qualificationStatus, QUALIFICATIONS),
      score: amount(raw.score),
      maximumMarks: amount(raw.maximumMarks),
      percentage: percentage(raw.percentage),
      percentile: optionalAmount(raw.percentile),
      rank: rankSet(raw.rank),
      totals: rankSet(raw.totals),
      nextLevel: nullableText(raw.nextLevel),
      sections: list(raw.sections ?? []).map(section),
      evaluationVersion: count(raw.evaluationVersion),
      publishedAt: nullableText(raw.publishedAt),
    };
    if (result.maximumMarks <= 0 || result.score > result.maximumMarks) throw new ShapeError();
    return result;
  });
}

// ---- Admin -------------------------------------------------------------------------------

function jobCounts(value: unknown): JobCounts {
  const raw = record(value);
  return {
    queued: count(raw.queued),
    processing: count(raw.processing),
    retrying: count(raw.retrying),
    failed: count(raw.failed),
    completed: count(raw.completed),
  };
}

function queueStats(value: unknown): QueueStats {
  const raw = record(value);
  return {
    ...jobCounts(raw),
    oldestQueuedAgeSeconds: optionalCount(raw.oldestQueuedAgeSeconds),
    avgProcessingMs: optionalAmount(raw.avgProcessingMs),
  };
}

function ranking(value: unknown): RankingState | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    status: oneOf(raw.status, RANKING_STATUSES),
    computedAt: nullableText(raw.computedAt),
    population: optionalCount(raw.population),
  };
}

/** The contract lists the last re-evaluations without a shape: only id, version and status are required. */
function reEvaluation(value: unknown): ReEvaluationSummary {
  const raw = record(value);
  const scope = typeof raw.scope === 'string' ? raw.scope : null;
  return {
    id: text(raw.reEvaluationId ?? raw.id),
    answerKeyVersion: count(raw.answerKeyVersion),
    status: oneOf(raw.status, RE_EVALUATION_STATUSES),
    reason: nullableText(raw.reason),
    scope: SCOPES.find((item) => item === scope) ?? null,
    requestedAt: nullableText(raw.requestedAt),
    attemptsQueued: optionalCount(raw.attemptsQueued),
    completedCount: optionalCount(raw.completedCount),
    failedCount: optionalCount(raw.failedCount),
  };
}

function failedJob(value: unknown): FailedJob {
  const raw = record(value);
  return {
    jobId: text(raw.jobId),
    attemptId: text(raw.attemptId),
    errorCode: nullableText(raw.errorCode),
    errorMessage: nullableText(raw.errorMessage),
    attempts: count(raw.attempts),
    lastAttemptAt: nullableText(raw.lastAttemptAt),
  };
}

export function parseOverview(payload: unknown): EvaluationOverview {
  return parseEnvelope(payload, 'exam evaluation', (data) => {
    const raw = record(data);
    const published = record(raw.published);
    const blockers = list(raw.blockers ?? []).map(text);
    const readyToPublish = bool(raw.readyToPublish);
    return {
      examId: text(raw.examId),
      answerKeyVersion: count(raw.answerKeyVersion),
      submittedAttempts: count(raw.submittedAttempts),
      evaluation: jobCounts(raw.evaluation),
      ranking: ranking(raw.ranking),
      published: {
        count: count(published.count),
        publishedAt: nullableText(published.publishedAt),
      },
      // Never offer publication on a response that says ready but also lists blockers.
      readyToPublish: readyToPublish && blockers.length === 0,
      blockers,
      reEvaluations: list(raw.reEvaluations ?? []).map(reEvaluation),
      failedJobs: list(raw.failedJobs ?? []).map(failedJob),
      queue: queueStats(raw.queue),
    };
  });
}

export function parseReEvaluationResult(payload: unknown): ReEvaluationResult {
  return parseEnvelope(payload, 're-evaluation', (data) => {
    const raw = record(data);
    return {
      reEvaluationId: text(raw.reEvaluationId),
      examId: text(raw.examId),
      attemptsQueued: count(raw.attemptsQueued),
      answerKeyVersion: count(raw.answerKeyVersion),
      status: oneOf(raw.status, RE_EVALUATION_STATUSES),
    };
  });
}
