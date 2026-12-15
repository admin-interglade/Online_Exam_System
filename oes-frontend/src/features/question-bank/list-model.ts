import { DIFFICULTIES, REVIEW_STATUSES } from '@/services/question-bank/question-bank-service';
import { type Difficulty, type QuestionBankQuery, type ReviewStatus } from '@/types/question-bank';

/** The list keeps search, filters and page in the URL (survives navigation and reloads). */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SEARCH = 200;
const MAX_TOPIC = 400;

/** The review queue is what admins come here for, so it is the default view. */
export const DEFAULT_QUERY: QuestionBankQuery = {
  q: '',
  reviewStatus: 'PENDING_REVIEW',
  categoryId: null,
  examLevelId: null,
  usableAtLevelId: null,
  difficulty: null,
  topic: null,
  importId: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

/** `reviewStatus=ALL` in the URL means "no status filter" (the default is pending review). */
const ALL = 'ALL';

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const uuid = (value: string | null) => (value !== null && UUID_PATTERN.test(value) ? value : null);

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): QuestionBankQuery {
  const status = params.get('reviewStatus');
  const difficulty = params.get('difficulty');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const topic = (params.get('topic') ?? '').trim().slice(0, MAX_TOPIC);
  return {
    q: (params.get('q') ?? '').slice(0, MAX_SEARCH),
    reviewStatus:
      status === ALL
        ? null
        : REVIEW_STATUSES.includes(status as ReviewStatus)
          ? (status as ReviewStatus)
          : DEFAULT_QUERY.reviewStatus,
    categoryId: uuid(params.get('categoryId')),
    examLevelId: uuid(params.get('examLevelId')),
    usableAtLevelId: uuid(params.get('usableAtLevelId')),
    difficulty: DIFFICULTIES.includes(difficulty as Difficulty) ? (difficulty as Difficulty) : null,
    topic: topic === '' ? null : topic,
    importId: uuid(params.get('importId')),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
  };
}

export function writeQuery(query: QuestionBankQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.reviewStatus !== DEFAULT_QUERY.reviewStatus) {
    params.set('reviewStatus', query.reviewStatus ?? ALL);
  }
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.examLevelId) params.set('examLevelId', query.examLevelId);
  if (query.usableAtLevelId) params.set('usableAtLevelId', query.usableAtLevelId);
  if (query.difficulty) params.set('difficulty', query.difficulty);
  if (query.topic) params.set('topic', query.topic);
  if (query.importId) params.set('importId', query.importId);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

/** Anything other than the default review queue. */
export function hasFilters(query: QuestionBankQuery): boolean {
  return (
    query.q.trim() !== '' ||
    query.reviewStatus !== DEFAULT_QUERY.reviewStatus ||
    query.categoryId !== null ||
    query.examLevelId !== null ||
    query.usableAtLevelId !== null ||
    query.difficulty !== null ||
    query.topic !== null ||
    query.importId !== null
  );
}

/** A reason is required to reject; it is trimmed and bounded like the backend. */
export function checkReason(reason: string, max: number): string | null {
  const trimmed = reason.trim();
  if (trimmed === '') return 'Give a reason for rejecting, so the author can correct the question.';
  if (trimmed.length > max) return `Keep the reason under ${String(max)} characters.`;
  return null;
}

/** "3 questions approved." / "2 approved, 1 skipped (already approved)." */
export function describeOutcome(outcome: {
  decision: 'APPROVE' | 'REJECT';
  updatedCount: number;
  skippedCount: number;
  results: readonly { outcome: string; message: string | null }[];
}): string {
  const verb = outcome.decision === 'APPROVE' ? 'approved' : 'rejected';
  const noun = (n: number) => (n === 1 ? 'question' : 'questions');
  if (outcome.skippedCount === 0) {
    return `${String(outcome.updatedCount)} ${noun(outcome.updatedCount)} ${verb}.`;
  }
  const reasons = [
    ...new Set(
      outcome.results
        .filter((result) => result.outcome === 'SKIPPED' && result.message)
        .map((result) => result.message ?? ''),
    ),
  ];
  return `${String(outcome.updatedCount)} ${verb}, ${String(outcome.skippedCount)} skipped. ${reasons.join(' ')}`.trim();
}
