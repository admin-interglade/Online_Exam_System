/**
 * Result review and publication (CONFIRMED: oes-backend docs/result-review-api.md). Paths are
 * relative to VITE_API_BASE_URL (`…/api/v1`).
 */
const exam = (id: string) => `/admin/exams/${encodeURIComponent(id)}/results`;
const attempt = (id: string) => `/admin/exam-attempts/${encodeURIComponent(id)}`;

export const RESULT_REVIEW_ENDPOINTS = {
  /** GET: exam-level statistics, score distribution and publication stage. */
  summary: (examId: string) => `${exam(examId)}/review-summary`,
  /** GET (?status&categoryId&schoolId&flagged&severity&qualificationStatus&minPercentage&maxPercentage&search&page&pageSize). */
  list: (examId: string) => `${exam(examId)}/review`,
  /** GET: categories and schools of the exam's attempts, for the filters. */
  options: (examId: string) => `${exam(examId)}/review/options`,
  /** GET (?scope&categoryIds=a,b): whether the scope can be published now, and why not. */
  readiness: (examId: string) => `${exam(examId)}/publication-readiness`,
  /** POST { scope, categoryIds?, publishAt: null }: publish now. */
  publish: (examId: string) => `${exam(examId)}/publish`,
  /** POST { scope, categoryIds?, publishAt }: schedule; DELETE: cancel the schedule. */
  schedule: (examId: string) => `${exam(examId)}/publication-schedule`,
  /** GET: current publication, schedule, history and totals. */
  publicationStatus: (examId: string) => `${exam(examId)}/publication-status`,
  /** GET: one attempt's result, flags, allowed decisions and history (audited). */
  attempt: (attemptId: string) => `${attempt(attemptId)}/result-review`,
  /** POST { decision, reason }. */
  decide: (attemptId: string) => `${attempt(attemptId)}/review`,
} as const;
