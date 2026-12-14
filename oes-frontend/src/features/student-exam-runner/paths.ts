export const STUDENT_EXAM_RUNNER_PATHS = {
  /** The exam screen of one attempt. */
  attemptPattern: '/app/student/exam-attempts/:attemptId',
  attempt: (attemptId: string) => `/app/student/exam-attempts/${encodeURIComponent(attemptId)}`,
  /** The submission receipt of a finished attempt. */
  receiptPattern: '/app/student/exam-attempts/:attemptId/receipt',
  receipt: (attemptId: string) =>
    `/app/student/exam-attempts/${encodeURIComponent(attemptId)}/receipt`,
  /** The result of a finished attempt (docs/exam-evaluation-api.md). */
  resultPattern: '/app/student/exam-attempts/:attemptId/result',
  result: (attemptId: string) =>
    `/app/student/exam-attempts/${encodeURIComponent(attemptId)}/result`,
} as const;
