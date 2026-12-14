/**
 * Level 1 re-attempt (oes-backend docs/reattempt-api.md, docs/api-contracts/reattempt.md).
 * Paths are relative to VITE_API_BASE_URL (`.../api/v1`). The student is the session: no student
 * id is ever sent. Payment verification stays the existing `PAYMENT_ENDPOINTS.verify`.
 */
const student = '/student/exams/level-1';
const rules = '/admin/exams/level-1/reattempt-rules';

export const REATTEMPT_ENDPOINTS = {
  /** GET: the server's answer, with a `reasonCode` and a kind `message` when not eligible. */
  eligibility: `${student}/reattempt-eligibility`,
  /** GET: the eligible exam cycles (empty when not eligible). */
  cycles: `${student}/reattempt-cycles`,
  /** POST { examId } with `Idempotency-Key`: 201 created, 200 for a repeated call. */
  register: `${student}/reattempt/register`,
  /** POST { examId }: the payment order for a PENDING_PAYMENT or PAYMENT_FAILED registration. */
  createOrder: `${student}/reattempt/create-order`,
  /** GET: the registration's status (the only source of "registered"). */
  registration: (registrationId: string) =>
    `${student}/reattempt/registration/${encodeURIComponent(registrationId)}`,
  /** GET: the student's Level 1 attempts, ascending by attempt number. Read-only. */
  attemptHistory: `${student}/attempt-history`,
  /** GET ?examId&history=true | PUT: the admin rules (`reattempt-rules:read|manage`). */
  rules,
} as const;
