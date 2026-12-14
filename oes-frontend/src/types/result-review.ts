/**
 * Result review and publication (CONFIRMED: oes-backend docs/result-review-api.md). Every count,
 * percentage, status and allowed decision comes from the server; nothing here is calculated in
 * the browser.
 */

export const REVIEW_STATUSES = [
  'PENDING_EVALUATION',
  'PENDING_REVIEW',
  'READY_TO_PUBLISH',
  'APPROVED',
  'WITHHELD',
  'DISQUALIFIED',
  'PUBLISHED',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_DECISIONS = ['APPROVE', 'WITHHOLD', 'DISQUALIFY'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const FLAG_SEVERITIES = ['WARNING', 'CRITICAL'] as const;
export type FlagSeverity = (typeof FLAG_SEVERITIES)[number];

export const QUALIFICATION_STATUSES = ['PENDING_RANKING', 'QUALIFIED', 'NOT_QUALIFIED'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];

export const PUBLICATION_SCOPES = ['ALL', 'CATEGORY'] as const;
export type PublicationScope = (typeof PUBLICATION_SCOPES)[number];

export const PUBLICATION_STATUSES = [
  'SCHEDULED',
  'PROCESSING',
  'PUBLISHED',
  'FAILED',
  'CANCELLED',
  'NOT_PUBLISHED',
] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

export const REVIEW_STAGES = [
  'AWAITING_EVALUATION',
  'IN_REVIEW',
  'READY_TO_PUBLISH',
  'SCHEDULED',
  'PARTIALLY_PUBLISHED',
  'PUBLISHED',
] as const;
export type ReviewStage = (typeof REVIEW_STAGES)[number];

export const LEADERBOARD_STEP_STATUSES = ['PENDING', 'PUBLISHED', 'SKIPPED', 'FAILED'] as const;
export type LeaderboardStepStatus = (typeof LEADERBOARD_STEP_STATUSES)[number];

export interface PublicationSummary {
  readonly publicationId: string;
  readonly status: Exclude<PublicationStatus, 'NOT_PUBLISHED'>;
  readonly scope: PublicationScope;
  readonly categoryIds: readonly string[];
  readonly publicationVersion: number | null;
  readonly scheduledAt: string | null;
  readonly publishedAt: string | null;
}

export interface ReviewSummary {
  readonly examId: string;
  readonly examTitle: string;
  readonly examLevel: string;
  readonly levelName: string;
  readonly examCycle: string | null;
  readonly totalAttempts: number;
  readonly evaluatedAttempts: number;
  readonly pendingEvaluation: number;
  readonly eligibleResults: number;
  readonly publishedResults: number;
  readonly flaggedAttempts: number;
  readonly pendingReview: number;
  readonly withheldAttempts: number;
  readonly disqualifiedAttempts: number;
  readonly statistics: {
    readonly passCount: number;
    readonly failCount: number;
    readonly passPercentage: number | null;
    readonly averageScore: number | null;
    readonly highestScore: number | null;
    readonly lowestScore: number | null;
  };
  readonly scoreDistribution: readonly { readonly range: string; readonly count: number }[];
  readonly stage: ReviewStage;
  readonly latestPublication: PublicationSummary | null;
}

export interface ReviewItem {
  readonly attemptId: string;
  readonly resultId: string | null;
  readonly studentId: string;
  readonly studentName: string;
  readonly schoolId: string | null;
  readonly schoolName: string | null;
  readonly categoryId: string | null;
  readonly category: string | null;
  readonly score: number | null;
  readonly maximumMarks: number | null;
  readonly percentage: number | null;
  readonly result: 'PASS' | 'FAIL' | null;
  readonly qualificationStatus: QualificationStatus | null;
  readonly reviewStatus: ReviewStatus;
  readonly proctoringFlags: number;
  readonly highestSeverity: FlagSeverity | null;
  readonly needsReview: boolean;
  readonly submittedAt: string | null;
}

export interface PageInfo {
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
}

export interface ReviewList {
  readonly items: readonly ReviewItem[];
  readonly pagination: PageInfo;
}

/** Server-side filters of the review list. Empty values are not sent. */
export interface ReviewListQuery {
  readonly status: ReviewStatus | null;
  readonly categoryId: string | null;
  readonly schoolId: string | null;
  readonly flagged: 'true' | 'false' | null;
  readonly severity: FlagSeverity | null;
  readonly qualificationStatus: QualificationStatus | null;
  readonly minPercentage: number | null;
  readonly maxPercentage: number | null;
  readonly search: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface FilterOption {
  readonly id: string;
  readonly name: string;
  readonly count: number;
}

export interface ReviewOptions {
  readonly categories: readonly FilterOption[];
  readonly schools: readonly FilterOption[];
}

export interface ProctoringFlag {
  readonly eventId: string;
  readonly type: string;
  readonly severity: FlagSeverity;
  readonly occurredAt: string;
}

export interface ReviewHistoryEntry {
  readonly reviewId: string;
  readonly decision: ReviewDecision;
  readonly reason: string | null;
  readonly previousStatus: string;
  readonly newStatus: string;
  readonly reviewerId: string;
  readonly reviewerName: string | null;
  readonly createdAt: string;
}

export interface SectionScore {
  readonly position: number;
  readonly name: string;
  readonly score: number;
  readonly maximumMarks: number;
  readonly percentage: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly unanswered: number;
}

export interface AttemptReview {
  readonly attemptId: string;
  readonly resultId: string | null;
  readonly exam: {
    readonly examId: string;
    readonly title: string;
    readonly level: string;
    readonly levelName: string;
  };
  readonly student: {
    readonly studentId: string;
    readonly name: string;
    readonly email: string | null;
    readonly schoolName: string | null;
    readonly category: string | null;
  };
  readonly attempt: {
    readonly attemptNumber: number;
    readonly status: string;
    readonly startedAt: string;
    readonly submittedAt: string | null;
    readonly submissionType: string | null;
  };
  readonly result: {
    readonly score: number;
    readonly maximumMarks: number;
    readonly percentage: number;
    readonly result: 'PASS' | 'FAIL';
    readonly qualificationStatus: QualificationStatus;
    readonly nextLevel: string | null;
    readonly evaluationVersion: number;
    readonly evaluatedAt: string;
    readonly resultStatus: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD';
    readonly publishedAt: string | null;
    readonly sections: readonly SectionScore[];
  } | null;
  readonly evaluationStatus: 'PENDING' | 'COMPLETED' | 'FAILED' | 'NOT_APPLICABLE';
  readonly reviewStatus: ReviewStatus;
  readonly allowedDecisions: readonly ReviewDecision[];
  readonly proctoring: {
    readonly flagCount: number;
    readonly needsReview: boolean;
    readonly flaggedByRules: boolean;
    readonly flaggedAt: string | null;
    readonly integrityScore: number | null;
    readonly highestSeverity: FlagSeverity | null;
    readonly countsByType: readonly { readonly type: string; readonly count: number }[];
    readonly flags: readonly ProctoringFlag[];
    readonly flagsTruncated: boolean;
    readonly evidenceAvailable: boolean;
  };
  readonly history: readonly ReviewHistoryEntry[];
}

export interface ReviewDecisionInput {
  readonly decision: ReviewDecision;
  readonly reason: string;
}

export interface ReviewDecisionResult {
  readonly attemptId: string;
  readonly reviewId: string;
  readonly decision: ReviewDecision;
  readonly previousStatus: ReviewStatus;
  readonly reviewStatus: ReviewStatus;
  readonly allowedDecisions: readonly ReviewDecision[];
  readonly rankingRecalculationQueued: boolean;
  readonly reviewedAt: string;
}

export interface ScopeCounts {
  readonly total: number;
  readonly pendingEvaluation: number;
  readonly pendingReview: number;
  readonly toPublish: number;
  readonly alreadyPublished: number;
  readonly withheld: number;
  readonly disqualified: number;
}

export interface PublicationReadiness {
  readonly examId: string;
  readonly scope: PublicationScope;
  readonly categoryIds: readonly string[];
  readonly ready: boolean;
  readonly blockers: readonly string[];
  readonly counts: ScopeCounts;
  readonly scheduled: PublicationSummary | null;
}

/** What the admin asks for. `publishAt` null = now. */
export interface PublicationRequest {
  readonly scope: PublicationScope;
  readonly categoryIds: readonly string[];
  readonly publishAt: string | null;
}

export interface Publication {
  readonly publicationId: string | null;
  readonly examId: string;
  readonly status: PublicationStatus;
  readonly scope: PublicationScope | null;
  readonly categoryIds: readonly string[];
  readonly scheduledAt: string | null;
  readonly publishedAt: string | null;
  readonly publicationVersion: number | null;
  readonly eligibleCount: number;
  readonly publishedCount: number;
  readonly withheldCount: number;
  readonly disqualifiedCount: number;
  readonly failure: { readonly code: string; readonly message: string } | null;
  readonly leaderboard: {
    readonly status: LeaderboardStepStatus;
    readonly rankingVersion: number | null;
    readonly message: string | null;
  };
  readonly notifications: { readonly sent: number; readonly pending: number };
  readonly alreadyPublished: boolean;
}

export interface PublicationStatusView {
  readonly examId: string;
  readonly current: Publication;
  readonly scheduled: Publication | null;
  readonly history: readonly Publication[];
  readonly totals: {
    readonly eligibleCount: number;
    readonly publishedCount: number;
    readonly withheldCount: number;
    readonly disqualifiedCount: number;
  };
}
