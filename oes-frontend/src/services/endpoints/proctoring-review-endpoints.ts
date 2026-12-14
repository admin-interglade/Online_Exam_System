/**
 * Proctoring review for administrators (oes-backend docs/proctoring-rules-api.md). Paths are
 * relative to VITE_API_BASE_URL. Scoped by the server to the reviewer's organization.
 */
const attempt = (id: string) => `/proctor/exam-attempts/${encodeURIComponent(id)}`;

export const PROCTORING_REVIEW_ENDPOINTS = {
  /** GET ?status=FLAGGED|PAUSED|ALL&page&pageSize: attempts flagged or paused by a rule. */
  queue: '/proctor/exam-attempts',
  /** GET: integrity score, the attempt's rules and every rule evaluation (audited). */
  integrity: (attemptId: string) => `${attempt(attemptId)}/integrity`,
  /** POST { reason }: lets a paused attempt continue; the deadline moves by the pause. */
  resumePaused: (attemptId: string) => `${attempt(attemptId)}/resume-paused`,
} as const;
