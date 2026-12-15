/** Question bank review (oes-backend docs/question-bank-api.md). */

export type ReviewStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
export type ReviewDecision = 'APPROVE' | 'REJECT';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type QuestionType =
  'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'NUMERIC' | 'SHORT_TEXT';

export interface NamedRef {
  readonly id: string;
  readonly name: string;
}

export interface QuestionSummary {
  readonly id: string;
  readonly stemPreview: string;
  readonly type: QuestionType;
  readonly category: NamedRef | null;
  readonly examLevel: NamedRef | null;
  readonly difficulty: Difficulty;
  readonly topic: string | null;
  readonly marks: number;
  readonly reviewStatus: ReviewStatus;
  readonly isActive: boolean;
  readonly importId: string | null;
  readonly similarity: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuestionDetail extends QuestionSummary {
  readonly stem: string;
  readonly explanation: string | null;
  readonly answerKey: Readonly<Record<string, unknown>> | null;
  readonly options: readonly { position: number; label: string; isCorrect: boolean }[];
  readonly imageUrl: string | null;
  readonly hasStoredImage: boolean;
  readonly review: {
    readonly reviewedBy: NamedRef | null;
    readonly reviewedAt: string | null;
    readonly reason: string | null;
  };
  readonly editableFields: readonly string[];
}

export interface QuestionBankPage {
  readonly items: readonly QuestionSummary[];
  readonly page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export interface CodedRef extends NamedRef {
  readonly code: string;
  readonly isActive: boolean;
}

export interface QuestionBankOptions {
  readonly categories: readonly CodedRef[];
  readonly examLevels: readonly CodedRef[];
  readonly topics: readonly string[];
  readonly reviewStatuses: readonly ReviewStatus[];
  readonly difficulties: readonly Difficulty[];
  readonly statusCounts: Readonly<Record<ReviewStatus, number>>;
}

/** Filters, page and size; everything lives in the URL. */
export interface QuestionBankQuery {
  readonly q: string;
  readonly reviewStatus: ReviewStatus | null;
  readonly categoryId: string | null;
  readonly examLevelId: string | null;
  readonly usableAtLevelId: string | null;
  readonly difficulty: Difficulty | null;
  /** One topic or a comma-separated list. */
  readonly topic: string | null;
  readonly importId: string | null;
  readonly page: number;
  readonly pageSize: number;
}

export interface ReviewRequest {
  readonly questionIds: readonly string[];
  readonly decision: ReviewDecision;
  readonly reason?: string;
}

export interface ReviewOutcome {
  readonly decision: ReviewDecision;
  readonly updatedCount: number;
  readonly skippedCount: number;
  readonly results: readonly {
    questionId: string;
    outcome: 'UPDATED' | 'SKIPPED';
    reviewStatus: ReviewStatus | null;
    skipReason: string | null;
    message: string | null;
  }[];
}

export interface QuestionUpdate {
  readonly stem?: string;
  readonly explanation?: string | null;
  readonly difficulty?: Difficulty;
  readonly topic?: string | null;
  readonly examLevelId?: string | null;
  readonly marks?: number;
  readonly isActive?: boolean;
  readonly expectedUpdatedAt: string;
}
