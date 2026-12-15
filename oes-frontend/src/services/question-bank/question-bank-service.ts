import { http } from '@/services/api/api-client';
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
import { QUESTION_BANK_ENDPOINTS } from '@/services/endpoints';
import {
  type CodedRef,
  type Difficulty,
  type NamedRef,
  type QuestionBankOptions,
  type QuestionBankPage,
  type QuestionBankQuery,
  type QuestionDetail,
  type QuestionSummary,
  type QuestionType,
  type QuestionUpdate,
  type ReviewOutcome,
  type ReviewRequest,
  type ReviewStatus,
} from '@/types/question-bank';

/*
 * Wire format of oes-backend `question-bank.schemas.ts` (inside the `{ data }` envelope). This is
 * the only place that knows field names.
 */

export const REVIEW_STATUSES: readonly ReviewStatus[] = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
];
export const DIFFICULTIES: readonly Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];
const QUESTION_TYPES: readonly QuestionType[] = [
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'TRUE_FALSE',
  'NUMERIC',
  'SHORT_TEXT',
];

export const QUESTION_BANK_QUERY_KEYS = {
  all: ['question-bank'] as const,
  options: () => [...QUESTION_BANK_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...QUESTION_BANK_QUERY_KEYS.all, 'list'] as const,
  list: (query: QuestionBankQuery) => [...QUESTION_BANK_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...QUESTION_BANK_QUERY_KEYS.all, 'detail', id] as const,
};

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function namedRef(value: unknown): NamedRef | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
}

function codedRef(value: unknown): CodedRef {
  const raw = record(value);
  return {
    id: text(raw.id),
    name: text(raw.name),
    code: text(raw.code),
    isActive: bool(raw.isActive),
  };
}

function readSummary(value: unknown): QuestionSummary {
  const raw = record(value);
  return {
    id: text(raw.id),
    stemPreview: text(raw.stemPreview),
    type: oneOf(raw.type, QUESTION_TYPES),
    category: namedRef(raw.category),
    examLevel: namedRef(raw.examLevel),
    difficulty: oneOf(raw.difficulty, DIFFICULTIES),
    topic: nullableText(raw.topic),
    marks: number(raw.marks),
    reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
    isActive: bool(raw.isActive),
    importId: nullableText(raw.importId),
    similarity: nullableText(raw.similarity),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

export function parseQuestionPage(payload: unknown): QuestionBankPage {
  return parseEnvelope(payload, 'question bank list', (data) => ({
    items: list(data).map(readSummary),
    page: pageMeta(record(record(payload).meta).pagination),
  }));
}

export function parseQuestionDetail(payload: unknown): QuestionDetail {
  return parseEnvelope(payload, 'question', (data) => {
    const raw = record(data);
    const review = record(raw.review);
    return {
      ...readSummary(raw),
      stem: text(raw.stem),
      explanation: nullableText(raw.explanation),
      answerKey: raw.answerKey === null ? null : record(raw.answerKey),
      options: list(raw.options).map((item) => {
        const option = record(item);
        return {
          position: count(option.position),
          label: text(option.label),
          isCorrect: bool(option.isCorrect),
        };
      }),
      imageUrl: nullableText(raw.imageUrl),
      hasStoredImage: bool(raw.hasStoredImage),
      review: {
        reviewedBy: namedRef(review.reviewedBy),
        reviewedAt: nullableText(review.reviewedAt),
        reason: nullableText(review.reason),
      },
      editableFields: list(raw.editableFields).map(text),
    };
  });
}

export function parseQuestionOptions(payload: unknown): QuestionBankOptions {
  return parseEnvelope(payload, 'question bank options', (data) => {
    const raw = record(data);
    const counts = record(raw.statusCounts);
    return {
      categories: list(raw.categories).map(codedRef),
      examLevels: list(raw.examLevels).map(codedRef),
      topics: list(raw.topics).map(text),
      reviewStatuses: list(raw.reviewStatuses).map((item) => oneOf(item, REVIEW_STATUSES)),
      difficulties: list(raw.difficulties).map((item) => oneOf(item, DIFFICULTIES)),
      statusCounts: {
        DRAFT: count(counts.DRAFT ?? 0),
        PENDING_REVIEW: count(counts.PENDING_REVIEW ?? 0),
        APPROVED: count(counts.APPROVED ?? 0),
        REJECTED: count(counts.REJECTED ?? 0),
      },
    };
  });
}

export function parseReviewOutcome(payload: unknown): ReviewOutcome {
  return parseEnvelope(payload, 'question review', (data) => {
    const raw = record(data);
    return {
      decision: oneOf(raw.decision, ['APPROVE', 'REJECT'] as const),
      updatedCount: count(raw.updatedCount),
      skippedCount: count(raw.skippedCount),
      results: list(raw.results).map((item) => {
        const result = record(item);
        return {
          questionId: text(result.questionId),
          outcome: oneOf(result.outcome, ['UPDATED', 'SKIPPED'] as const),
          reviewStatus:
            result.reviewStatus === null ? null : oneOf(result.reviewStatus, REVIEW_STATUSES),
          skipReason: nullableText(result.skipReason),
          message: nullableText(result.message),
        };
      }),
    };
  });
}

/** Only filters that are set are sent; the backend rejects empty values. */
export function questionListParams(query: QuestionBankQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.reviewStatus) params.reviewStatus = query.reviewStatus;
  if (query.categoryId) params.categoryId = query.categoryId;
  if (query.examLevelId) params.examLevelId = query.examLevelId;
  else if (query.usableAtLevelId) params.usableAtLevelId = query.usableAtLevelId;
  if (query.difficulty) params.difficulty = query.difficulty;
  if (query.topic) params.topic = query.topic;
  if (query.importId) params.importId = query.importId;
  return params;
}

/** Question bank review. Every call throws ApiError on failure. */
export const questionBankService = {
  async fetchOptions(signal?: AbortSignal): Promise<QuestionBankOptions> {
    return parseQuestionOptions(
      await http.get<unknown>(QUESTION_BANK_ENDPOINTS.options, { signal }),
    );
  },

  async fetchQuestions(query: QuestionBankQuery, signal?: AbortSignal): Promise<QuestionBankPage> {
    return parseQuestionPage(
      await http.get<unknown>(QUESTION_BANK_ENDPOINTS.list, {
        params: questionListParams(query),
        signal,
      }),
    );
  },

  async fetchQuestion(id: string, signal?: AbortSignal): Promise<QuestionDetail> {
    return parseQuestionDetail(
      await http.get<unknown>(QUESTION_BANK_ENDPOINTS.detail(id), { signal }),
    );
  },

  async updateQuestion(id: string, update: QuestionUpdate): Promise<QuestionDetail> {
    return parseQuestionDetail(
      await http.patch<unknown>(QUESTION_BANK_ENDPOINTS.detail(id), update),
    );
  },

  async review(request: ReviewRequest): Promise<ReviewOutcome> {
    return parseReviewOutcome(
      await http.post<unknown>(QUESTION_BANK_ENDPOINTS.review, {
        questionIds: request.questionIds,
        decision: request.decision,
        ...(request.reason ? { reason: request.reason } : {}),
      }),
    );
  },
};
