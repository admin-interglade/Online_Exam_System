const id = (value: string) => encodeURIComponent(value);

export const RESULT_REVIEW_PATHS = {
  /** Admin → Exams → Results → Review (dashboard and list). */
  reviewPattern: '/app/admin/exams/:examId/results/review',
  review: (examId: string, search = '') =>
    `/app/admin/exams/${id(examId)}/results/review${search ? `?${search}` : ''}`,
  /** Admin → Exam attempt → Result review. */
  attemptPattern: '/app/admin/exam-attempts/:attemptId/review',
  attempt: (attemptId: string) => `/app/admin/exam-attempts/${id(attemptId)}/review`,
  /** Admin → Exams → Results → Publish. */
  publishPattern: '/app/admin/exams/:examId/results/publish',
  publish: (examId: string) => `/app/admin/exams/${id(examId)}/results/publish`,
} as const;
