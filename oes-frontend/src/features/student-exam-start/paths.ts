import { STUDENT_EXAM_RUNNER_PATHS } from '@/features/student-exam-runner/paths';

export const STUDENT_EXAM_START_PATHS = {
  /** Exam details, eligibility and Start Exam. `:examId` is the exam (event) id. */
  detailPattern: '/app/student/exams/:examId',
  detail: (examId: string) => `/app/student/exams/${encodeURIComponent(examId)}`,
  /** The exam screen the server's attempt opens (owned by the exam runner feature). */
  attempt: (_examId: string, attemptId: string) => STUDENT_EXAM_RUNNER_PATHS.attempt(attemptId),
} as const;
