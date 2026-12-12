/**
 * Exam evaluation (oes-backend docs/exam-evaluation-api.md): the student's result and the admin
 * evaluation, ranking, publication and re-evaluation screens.
 */

export type ResultOutcome = 'PASS' | 'FAIL';

/**
 * The student's qualification for the next level, as the backend decided it. The frontend never
 * works this out itself.
 */
export type QualificationStatus = 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING' | 'NOT_ELIGIBLE';

export interface RankSet {
  readonly overall: number | null;
  readonly category: number | null;
  readonly school: number | null;
}

/**
 * One section of the published result. The average and topper score are anonymous aggregates of
 * the exam's ranking population (null until a ranking exists); they never identify a student.
 */
export interface SectionAnalysis {
  readonly sectionId: string;
  readonly name: string;
  readonly maxMarks: number;
  readonly marksObtained: number;
  readonly percentage: number;
  readonly correctCount: number;
  readonly incorrectCount: number;
  readonly unansweredCount: number;
  readonly averageScore: number | null;
  readonly topperScore: number | null;
  readonly differenceFromAverage: number | null;
  readonly differenceFromTopper: number | null;
}

export interface QualificationActions {
  readonly viewNextLevel: boolean;
  readonly improvementPlan: boolean;
  readonly registerReattempt: boolean;
}

export interface Qualification {
  readonly status: QualificationStatus;
  /** Level code (LEVEL_2) and its name; only for QUALIFIED and NOT_ELIGIBLE. */
  readonly nextLevel: string | null;
  readonly nextLevelName: string | null;
  /** True: an exam of the next level is open to the student; null: not applicable. */
  readonly nextExamAvailable: boolean | null;
  readonly message: string;
  readonly nextSteps: readonly string[];
  /** The actions the page may offer (decided by the backend). */
  readonly actions: QualificationActions;
}

/**
 * A published result (oes-backend docs/student-result-api.md). Only the student's own values; no
 * correct answers and no per-question detail are ever returned. An unpublished result is not a
 * value at all: the API answers 409 RESULT_NOT_PUBLISHED.
 */
export interface StudentResult {
  readonly attemptId: string;
  readonly exam: {
    readonly examId: string;
    readonly name: string;
    readonly level: string;
    readonly levelName: string;
    readonly examCycle: string | null;
  };
  readonly student: { readonly name: string; readonly rollNumber: string | null };
  readonly result: {
    readonly totalMarks: number;
    readonly marksObtained: number;
    readonly percentage: number;
    readonly percentile: number | null;
    readonly overallRank: number | null;
    readonly categoryRank: number | null;
    readonly schoolRank: number | null;
    readonly totals: RankSet;
    readonly outcome: ResultOutcome;
    readonly status: QualificationStatus;
    readonly publishedAt: string | null;
    readonly evaluationVersion: number;
  };
  /** null: not included in this response; read it from the sections endpoint (lazy loading). */
  readonly sections: readonly SectionAnalysis[] | null;
  readonly qualification: Qualification;
  readonly download: { readonly available: boolean };
}

export interface ResultFile {
  readonly blob: Blob;
  readonly fileName: string;
}

export type ReattemptReason =
  | 'NO_LEVEL_1_ATTEMPT'
  | 'ALREADY_QUALIFIED'
  | 'RESULT_NOT_PUBLISHED'
  | 'ATTEMPT_IN_PROGRESS'
  | 'NO_ATTEMPTS_LEFT'
  | 'EXAM_CLOSED';

/** `GET /student/exams/level-1/reattempt-eligibility`: the backend's answer, shown as is. */
export interface ReattemptEligibility {
  readonly eligible: boolean;
  readonly reason: ReattemptReason | null;
  readonly message: string;
  readonly exam: {
    readonly examId: string;
    readonly name: string;
    readonly level: string;
    readonly levelName: string;
    readonly examCycle: string | null;
    readonly startsAt: string | null;
    readonly endsAt: string | null;
  } | null;
  readonly attempts: {
    readonly used: number;
    readonly max: number;
    readonly remaining: number;
  } | null;
  readonly fee: {
    readonly required: boolean;
    readonly amount: number;
    readonly currency: string;
    readonly paid: boolean;
  } | null;
}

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
