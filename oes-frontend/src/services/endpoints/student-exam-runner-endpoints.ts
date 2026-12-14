/**
 * Exam runner, from oes-backend docs/exam-runner-api.md (paths relative to VITE_API_BASE_URL).
 * The student is the session: no student id is ever sent.
 */
const attempt = (id: string) => `/student/exam-attempts/${encodeURIComponent(id)}`;

export const STUDENT_EXAM_RUNNER_ENDPOINTS = {
  /** GET: questions, sections, palette statuses and the server clock (reload recovery too). */
  questions: (attemptId: string) => `${attempt(attemptId)}/questions`,
  /** GET: timer synchronisation and the attempt status. */
  status: (attemptId: string) => `${attempt(attemptId)}/status`,
  /** POST { questionId }: opens a question (records the visit, enforces section access). */
  navigate: (attemptId: string) => `${attempt(attemptId)}/navigate`,
  /** PUT { answer }: saves, changes or clears (answer null) the answer. */
  answer: (attemptId: string, questionId: string) =>
    `${attempt(attemptId)}/answers/${encodeURIComponent(questionId)}`,
  /** PATCH { markedForReview }. */
  review: (attemptId: string, questionId: string) =>
    `${attempt(attemptId)}/questions/${encodeURIComponent(questionId)}/review`,
  /** POST: fullscreen exit, tab switch and similar events. */
  proctorEvents: (attemptId: string) => `${attempt(attemptId)}/proctor-events`,
  /** POST { events, device }: up to 50 events, each stored once (docs/proctoring-events-api.md). */
  proctorEventBatch: (attemptId: string) => `${attempt(attemptId)}/proctor-events/batch`,
  /** GET: webcam and audio monitoring settings (docs/exam-monitoring-api.md). */
  monitoring: (attemptId: string) => `${attempt(attemptId)}/monitoring`,
  /** POST { snapshotId, data… }: one webcam snapshot, idempotent per snapshotId. */
  snapshots: (attemptId: string) => `${attempt(attemptId)}/snapshots`,
  /** POST { questionId… }: bulk synchronisation of queued answers (docs/exam-recovery-api.md). */
  syncAnswers: (attemptId: string) => `${attempt(attemptId)}/answers/sync`,
  /** POST { sessionId }: starts, continues or resumes the exam session. */
  resume: (attemptId: string) => `${attempt(attemptId)}/resume`,
  /** POST { submissionType, idempotencyKey }: finishes the attempt (idempotent). */
  submit: (attemptId: string) => `${attempt(attemptId)}/submit`,
  /** GET: counts from the saved answers and whether the attempt can still be submitted. */
  submissionSummary: (attemptId: string) => `${attempt(attemptId)}/submission-summary`,
  /** GET: the receipt of a finished attempt (docs/exam-submission-api.md). */
  submissionReceipt: (attemptId: string) => `${attempt(attemptId)}/submission-receipt`,
} as const;
