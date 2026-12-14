/**
 * Exam start eligibility, from oes-backend docs/exam-eligibility-api.md (paths relative to
 * VITE_API_BASE_URL). The student is the session: no student id is ever sent.
 */
const exam = (id: string) => `/student/exams/${encodeURIComponent(id)}`;

export const STUDENT_EXAM_START_ENDPOINTS = {
  /** GET: every eligibility check for the exam. Re-run by the server on start. */
  eligibility: (examId: string) => `${exam(examId)}/eligibility`,
  /** GET: the instructions, the technical requirements, the declaration and the eligibility. */
  instructions: (examId: string) => `${exam(examId)}/instructions`,
  /** POST { consentAccepted: true, consentVersion }: records the declaration (server time and IP). */
  consent: (examId: string) => `${exam(examId)}/consent`,
  /** POST { checkSessionId, results }: stores what the browser's system check found (advisory). */
  systemCheck: (examId: string) => `${exam(examId)}/system-check`,
  /** POST { consentConfirmed: true }: creates (or returns) the attempt after re-checking all. */
  start: (examId: string) => `${exam(examId)}/start`,
  /**
   * Pre-exam identity verification (oes-backend docs/exam-identity-verification-api.md).
   * GET: the requirements, the authoritative state and the start gate.
   */
  identityVerification: (examId: string) => `${exam(examId)}/identity-verification`,
  /** POST { submissionId, contentType, data }: the selfie; the server compares and decides. */
  identitySelfie: (examId: string) => `${exam(examId)}/identity-verification/selfie`,
  /** POST { submissionId, contentType, data }: an ID card image, stored as evidence only. */
  identityIdCard: (examId: string) => `${exam(examId)}/identity-verification/id-card`,
} as const;

/** The browser's connectivity test (public, tiny). Paths relative to VITE_API_BASE_URL. */
export const SYSTEM_HEALTH_ENDPOINTS = {
  /** GET: a tiny response; its round trip is the latency. */
  connectivity: '/system/health/connectivity',
  /** GET ?size: random bytes for the controlled speed test, only when the exam asks for it. */
  connectivityPayload: '/system/health/connectivity/payload',
} as const;
