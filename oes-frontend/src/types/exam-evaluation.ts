/**
 * Exam evaluation (oes-backend docs/exam-evaluation-api.md): the student's result and the admin
 * evaluation, ranking, publication and re-evaluation screens.
 */

export type ResultOutcome = 'PASS' | 'FAIL';
export type QualificationStatus = 'QUALIFIED' | 'NOT_QUALIFIED';
export type ResultWaitingStatus = 'PENDING' | 'PROCESSING' | 'FAILED';

/** Evaluation is not finished, not published yet, or failed technically: never a score. */
export interface ResultWaiting {
  readonly attemptId: string;
  readonly evaluationStatus: ResultWaitingStatus;
  readonly message: string;
}

export interface RankSet {
  readonly overall: number | null;
  readonly category: number | null;
  readonly school: number | null;
}

export interface SectionResult {
  readonly sectionId: string;
  readonly name: string;
  readonly score: number;
  readonly maximumMarks: number;
  readonly percentage: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly unanswered: number;
}

/** A published result. No correct answers and no per-question detail are ever returned. */
export interface PublishedResult {
  readonly attemptId: string;
  readonly evaluationStatus: 'COMPLETED';
  readonly result: ResultOutcome;
  readonly qualificationStatus: QualificationStatus;
  readonly score: number;
  readonly maximumMarks: number;
  readonly percentage: number;
  readonly percentile: number | null;
  readonly rank: RankSet;
  readonly totals: RankSet;
  /** Level code (e.g. LEVEL_2); only when qualified. */
  readonly nextLevel: string | null;
  readonly sections: readonly SectionResult[];
  readonly evaluationVersion: number;
  readonly publishedAt: string | null;
}

export type StudentResult = ResultWaiting | PublishedResult;

// ---- Admin -------------------------------------------------------------------------------

export type JobCounts = {
  readonly queued: number;
  readonly processing: number;
  readonly retrying: number;
  readonly failed: number;
  readonly completed: number;
};

export interface QueueStats extends JobCounts {
  readonly oldestQueuedAgeSeconds: number | null;
  readonly avgProcessingMs: number | null;
}

export type RankingRunStatus = 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface RankingState {
  readonly status: RankingRunStatus;
  readonly computedAt: string | null;
  readonly population: number | null;
}

export type ReEvaluationStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export type ReEvaluationScope = 'ALL_ATTEMPTS' | 'AFFECTED_QUESTIONS';

export interface ReEvaluationSummary {
  readonly id: string;
  readonly answerKeyVersion: number;
  readonly status: ReEvaluationStatus;
  readonly reason: string | null;
  readonly scope: ReEvaluationScope | null;
  readonly requestedAt: string | null;
  readonly attemptsQueued: number | null;
  readonly completedCount: number | null;
  readonly failedCount: number | null;
}

export interface FailedJob {
  readonly jobId: string;
  readonly attemptId: string;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly attempts: number;
  readonly lastAttemptAt: string | null;
}

export interface EvaluationOverview {
  readonly examId: string;
  readonly answerKeyVersion: number;
  readonly submittedAttempts: number;
  readonly evaluation: JobCounts;
  readonly ranking: RankingState | null;
  readonly published: { readonly count: number; readonly publishedAt: string | null };
  readonly readyToPublish: boolean;
  readonly blockers: readonly string[];
  readonly reEvaluations: readonly ReEvaluationSummary[];
  readonly failedJobs: readonly FailedJob[];
  readonly queue: QueueStats;
}

export interface ReEvaluationInput {
  readonly answerKeyVersion: number;
  readonly reason: string;
  readonly scope: ReEvaluationScope;
  readonly questionIds?: readonly string[];
}

export interface ReEvaluationResult {
  readonly reEvaluationId: string;
  readonly examId: string;
  readonly attemptsQueued: number;
  readonly answerKeyVersion: number;
  readonly status: ReEvaluationStatus;
}

export const RE_EVALUATION_REASON_MIN = 5;
export const RE_EVALUATION_REASON_MAX = 500;
export const RE_EVALUATION_QUESTION_LIMIT = 200;
