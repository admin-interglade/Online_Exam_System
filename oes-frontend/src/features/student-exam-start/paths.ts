export const STUDENT_EXAM_START_PATHS = {
  /** Exam details, eligibility and Start Exam. `:examId` is the exam (event) id. */
  detailPattern: '/app/student/exams/:examId',
  detail: (examId: string) => `/app/student/exams/${encodeURIComponent(examId)}`,
  /** Shown after the server created (or returned) an attempt. */
  attemptPattern: '/app/student/exams/:examId/attempts/:attemptId',
  attempt: (examId: string, attemptId: string) =>
    `/app/student/exams/${encodeURIComponent(examId)}/attempts/${encodeURIComponent(attemptId)}`,
} as const;
