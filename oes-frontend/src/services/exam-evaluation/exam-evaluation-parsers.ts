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
  type Qualification,
  type QueueStats,
  type RankingState,
  type RankSet,
  type ReattemptEligibility,
  type ReEvaluationResult,
  type ReEvaluationSummary,
  type SectionAnalysis,
  type StudentResult,
} from '@/types/exam-evaluation';

/*
 * Strict readers for the evaluation responses (docs/exam-evaluation-api.md). A missing score,
 * status or id is a broken response and becomes an ApiError: a result is never guessed.
 */

const OUTCOMES = ['PASS', 'FAIL'] as const;
const QUALIFICATIONS = ['QUALIFIED', 'NOT_QUALIFIED', 'PENDING', 'NOT_ELIGIBLE'] as const;
const REATTEMPT_REASONS = [
  'NO_LEVEL_1_ATTEMPT',
  'ALREADY_QUALIFIED',
  'RESULT_NOT_PUBLISHED',
  'ATTEMPT_IN_PROGRESS',
  'NO_ATTEMPTS_LEFT',
  'EXAM_CLOSED',
] as const;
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

/** A signed finite number (a difference from the average or the topper can be negative). */
function optionalSigned(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function sectionAnalysis(value: unknown): SectionAnalysis {
  const raw = record(value);
  const section: SectionAnalysis = {
    sectionId: text(raw.sectionId),
    name: text(raw.name),
    maxMarks: amount(raw.maxMarks),
    marksObtained: amount(raw.marksObtained),
    percentage: percentage(raw.percentage),
    correctCount: count(raw.correctCount),
    incorrectCount: count(raw.incorrectCount),
    unansweredCount: count(raw.unansweredCount),
    averageScore: optionalAmount(raw.averageScore),
    topperScore: optionalAmount(raw.topperScore),
    differenceFromAverage: optionalSigned(raw.differenceFromAverage),
    differenceFromTopper: optionalSigned(raw.differenceFromTopper),
  };
  if (section.marksObtained > section.maxMarks) throw new ShapeError();
  return section;
}

function qualification(value: unknown): Qualification {
  const raw = record(value);
  const actions = record(raw.actions);
  return {
    status: oneOf(raw.status, QUALIFICATIONS),
    nextLevel: nullableText(raw.nextLevel),
    nextLevelName: nullableText(raw.nextLevelName),
    nextExamAvailable:
      raw.nextExamAvailable === null || raw.nextExamAvailable === undefined
        ? null
        : bool(raw.nextExamAvailable),
    message: text(raw.message),
    nextSteps: list(raw.nextSteps ?? []).map(text),
    // Only an explicit true offers an action: a missing flag never shows a button.
    actions: {
      viewNextLevel: actions.viewNextLevel === true,
      improvementPlan: actions.improvementPlan === true,
      registerReattempt: actions.registerReattempt === true,
    },
  };
}

/** A published result. Anything not published arrives as an error, never as a value. */
export function parseStudentResult(payload: unknown): StudentResult {
  return parseEnvelope(payload, 'exam result', (data): StudentResult => {
    const raw = record(data);
    const exam = record(raw.exam);
    const student = record(raw.student);
    const values = record(raw.result);
    const download = record(raw.download ?? {});
    const parsed: StudentResult = {
      attemptId: text(raw.attemptId),
      exam: {
        examId: text(exam.examId),
        name: text(exam.name),
        level: text(exam.level),
        levelName: text(exam.levelName),
        examCycle: nullableText(exam.examCycle),
      },
      student: { name: text(student.name), rollNumber: nullableText(student.rollNumber) },
      result: {
        totalMarks: amount(values.totalMarks),
        marksObtained: amount(values.marksObtained),
        percentage: percentage(values.percentage),
        percentile: optionalAmount(values.percentile),
        overallRank: rank(values.overallRank),
        categoryRank: rank(values.categoryRank),
        schoolRank: rank(values.schoolRank),
        totals: rankSet(values.totals),
        outcome: oneOf(values.outcome, OUTCOMES),
        status: oneOf(values.status, QUALIFICATIONS),
        publishedAt: nullableText(values.publishedAt),
        evaluationVersion: count(values.evaluationVersion),
      },
      sections:
        raw.sections === null || raw.sections === undefined
          ? null
          : list(raw.sections).map(sectionAnalysis),
      qualification: qualification(raw.qualification),
      download: { available: download.available === true },
    };
    const { totalMarks, marksObtained } = parsed.result;
    if (totalMarks <= 0 || marksObtained > totalMarks) throw new ShapeError();
    return parsed;
  });
}

export function parseResultSections(payload: unknown): readonly SectionAnalysis[] {
  return parseEnvelope(payload, 'section analysis', (data) =>
    list(record(data).sections ?? []).map(sectionAnalysis),
  );
}

export function parseReattemptEligibility(payload: unknown): ReattemptEligibility {
  return parseEnvelope(payload, 're-attempt eligibility', (data): ReattemptEligibility => {
    const raw = record(data);
    const eligible = bool(raw.eligible);
    const exam = raw.exam === null || raw.exam === undefined ? null : record(raw.exam);
    const attempts =
      raw.attempts === null || raw.attempts === undefined ? null : record(raw.attempts);
    const fee = raw.fee === null || raw.fee === undefined ? null : record(raw.fee);
    return {
      eligible,
      reason:
        raw.reason === null || raw.reason === undefined
          ? null
          : oneOf(raw.reason, REATTEMPT_REASONS),
      message: text(raw.message),
      exam: exam && {
        examId: text(exam.examId),
        name: text(exam.name),
        level: text(exam.level),
        levelName: text(exam.levelName),
        examCycle: nullableText(exam.examCycle),
        startsAt: nullableText(exam.startsAt),
        endsAt: nullableText(exam.endsAt),
      },
      attempts: attempts && {
        used: count(attempts.used),
        max: count(attempts.max),
        remaining: count(attempts.remaining),
      },
      fee: fee && {
        required: bool(fee.required),
        amount: amount(fee.amount),
        currency: text(fee.currency),
        paid: bool(fee.paid),
      },
    };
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
