/**
 * Next-level eligibility (CONFIRMED: oes-backend docs/level-eligibility-api.md). Paths are
 * relative to VITE_API_BASE_URL (`…/api/v1`). The student is the session: no student id is sent.
 */
const exam = (id: string) => `/admin/exams/${encodeURIComponent(id)}/eligibility`;

export const STUDENT_LEVEL_ENDPOINTS = {
  /** GET: the student's invitation for Level 2 (eligibility, exam and schedule). */
  level2: '/student/exams/level-2',
  /** GET: whether the latest Level 1 exam can be re-attempted, attempts left and the fee. */
  level1Reattempt: '/student/exams/level-1/reattempt-eligibility',
} as const;

export const LEVEL_ELIGIBILITY_ENDPOINTS = {
  /** GET (list) and POST (grant an exceptional eligibility). */
  collection: (examId: string) => exam(examId),
  /** POST { reason }: withdraws an eligibility. */
  revoke: (examId: string, eligibilityId: string) =>
    `${exam(examId)}/${encodeURIComponent(eligibilityId)}/revoke`,
  /** POST: creates the eligibility of every qualified student of the previous level. */
  sync: (examId: string) => `${exam(examId)}/sync`,
} as const;
