/**
 * Where dashboard actions lead. The exam, practice, ranking, result and notification screens are built
 * by their own tickets; until a screen exists its destination stays `null` and the dashboard
 * shows the action disabled with a short note, never a link to a missing page. Fill these in
 * as those features are registered.
 */
import { competitionRegistrationPath } from '@/features/competition-registration/paths';
import { LEADERBOARD_PATHS } from '@/features/leaderboard/paths';
import { PRACTICE_PATH } from '@/features/practice-test/paths';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';
import { STUDENT_RESULTS_PATH } from '@/features/student-results/paths';
import { STUDENT_STUDY_MATERIAL_PATHS } from '@/features/student-study-materials/paths';

export interface StudentDestinations {
  /** Competition registration form for an exam (Enroll), which leads on to payment. */
  readonly enroll: ((examId: string) => string) | null;
  /** Registration-fee payment workflow. */
  readonly payment: string | null;
  /** Payment history and receipts. */
  readonly paymentHistory: string | null;
  /** Exam start for an exam id (the start endpoint revalidates eligibility). */
  readonly examStart: ((examId: string) => string) | null;
  /** Full result for a result id. */
  readonly result: ((resultId: string) => string) | null;
  /** All notifications and announcements. */
  readonly notifications: string | null;
  /** Practice-test start screen. */
  readonly practice: string | null;
  /** Previous practice test results (the student's results page). */
  readonly practiceResults: string | null;
  /** The study material library. */
  readonly studyMaterials: string | null;
  /** Full leaderboard / ranking screen. */
  readonly ranking: string | null;
}

export const STUDENT_DESTINATIONS: StudentDestinations = {
  enroll: competitionRegistrationPath,
  payment: '/app/student/payment',
  paymentHistory: '/app/student/payments',
  examStart: STUDENT_EXAM_START_PATHS.detail,
  result: null,
  notifications: null,
  practice: PRACTICE_PATH,
  practiceResults: STUDENT_RESULTS_PATH,
  studyMaterials: STUDENT_STUDY_MATERIAL_PATHS.list,
  ranking: LEADERBOARD_PATHS.student,
};
