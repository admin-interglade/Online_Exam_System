/**
 * Question bank review (Portal Admin / Organization Admin): oes-backend `modules/question-bank`
 * (`/admin/questions`). Contract: oes-backend/docs/question-bank-api.md.
 */
export const QUESTION_BANK_ENDPOINTS = {
  /** GET: paginated list with filters (`reviewStatus`, `categoryId`, `topic`, `importId`, …). */
  list: '/admin/questions',
  /** GET: categories, levels, topics, statuses and counts per status. */
  options: '/admin/questions/options',
  /** GET one question; PATCH to correct it (`expectedUpdatedAt` required). */
  detail: (questionId: string) => `/admin/questions/${encodeURIComponent(questionId)}`,
  /** POST `{ questionIds, decision: 'APPROVE' | 'REJECT', reason? }`. */
  review: '/admin/questions/review',
} as const;
