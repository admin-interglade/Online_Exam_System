/**
 * Practice tests, from the contract in oes-backend/docs/practice-tests-api.md (paths relative to
 * VITE_API_BASE_URL). The student is the session: no student id is ever sent.
 */
const attempt = (id: string) => `/attempts/${encodeURIComponent(id)}`;

export const PRACTICE_TEST_ENDPOINTS = {
  /** GET: configuration and, for a student, the daily allowance. Public. */
  info: '/practice',
  /** POST: create (or resume) a practice attempt. */
  attempts: '/attempts',
  /** GET: the attempt, for resuming. */
  attempt,
  /** POST: start the server timer. */
  begin: (id: string) => `${attempt(id)}/begin`,
  /** POST: answer or skip the current question. */
  answers: (id: string) => `${attempt(id)}/answers`,
  /** POST: finish the attempt. */
  submit: (id: string) => `${attempt(id)}/submit`,
  /** GET: the scorecard (completed attempts only). */
  result: (id: string) => `${attempt(id)}/result`,
  /** GET: answers, correct answers and explanations (completed attempts only). */
  review: (id: string) => `${attempt(id)}/review`,
} as const;
