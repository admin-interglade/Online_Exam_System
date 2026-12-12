/**
 * Exam evaluation (CONFIRMED: oes-backend docs/exam-evaluation-api.md). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`). The student is the session: no student id is ever sent.
 */
const exam = (id: string) => `/admin/exams/${encodeURIComponent(id)}`;

const result = (attemptId: string) =>
  `/student/exam-attempts/${encodeURIComponent(attemptId)}/result`;

/** The student's published result (CONFIRMED: oes-backend docs/student-result-api.md). */
export const STUDENT_EXAM_RESULT_ENDPOINTS = {
  /** GET: the published result; 409 RESULT_NOT_PUBLISHED before publication. */
  result,
  /** GET: the section analysis alone (same checks as the result). */
  sections: (attemptId: string) => `${result(attemptId)}/sections`,
  /** GET: the official result PDF (application/pdf). */
  download: (attemptId: string) => `${result(attemptId)}/download`,
} as const;

export const EXAM_EVALUATION_ENDPOINTS = {
  /** GET: queue, ranking, publication readiness, failed jobs and re-evaluations. */
  overview: (examId: string) => `${exam(examId)}/evaluation`,
  /** POST: re-queues the dead-lettered evaluation jobs. */
  retryFailed: (examId: string) => `${exam(examId)}/evaluation/retry-failed`,
  /** POST: queues a ranking run now. */
  rankings: (examId: string) => `${exam(examId)}/evaluation/rankings`,
  /** POST { confirm: true }: publishes the results (only when ready). */
  publish: (examId: string) => `${exam(examId)}/results/publish`,
  /** POST { answerKeyVersion, reason, scope, questionIds? }: queues a re-evaluation (202). */
  reEvaluate: (examId: string) => `${exam(examId)}/re-evaluate`,
} as const;
