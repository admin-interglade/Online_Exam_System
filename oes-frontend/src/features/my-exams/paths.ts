import { STUDENT_EXAM_RUNNER_PATHS } from '@/features/student-exam-runner/paths';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';

export const MY_EXAMS_PATHS = {
  /** Upcoming and past exams; tab, page and filters live in the query string. */
  list: '/app/student/my-exams',
  /**
   * Start Exam: the existing exam start page (instructions, declaration, system and identity
   * checks), which then calls `POST /start`. The server re-checks everything there.
   */
  start: (examId: string) => STUDENT_EXAM_START_PATHS.detail(examId),
  /** Continue Exam and a fresh start land on the exam runner of the attempt. */
  attempt: (attemptId: string) => STUDENT_EXAM_RUNNER_PATHS.attempt(attemptId),
  /** View Result: the existing result page (OES-78). */
  result: (attemptId: string) => STUDENT_EXAM_RUNNER_PATHS.result(attemptId),
} as const;
