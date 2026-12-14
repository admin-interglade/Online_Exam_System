import { STUDENT_RESULTS_PATH } from '@/features/student-results/paths';

/** The result page's own route stays with the attempt paths (the receipt links to it). */
export { STUDENT_EXAM_RUNNER_PATHS } from '@/features/student-exam-runner/paths';

export const STUDENT_EXAM_RESULT_PATHS = {
  /** Re-attempt registration for a non-qualified Level 1 result (eligibility and fee). */
  level1Reattempt: '/app/student/exams/level-1/reattempt',
  /**
   * The improvement plan: the practice history with its topic analytics (strong and weak
   * topics). There is no separate improvement-plan page yet.
   */
  improvementPlan: STUDENT_RESULTS_PATH,
  /** "Back to Dashboard". */
  dashboard: '/app/student',
} as const;
