import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_EXAM_START_ACCESS } from './access';
import { STUDENT_EXAM_START_PATHS } from './paths';

/**
 * Exam start for students: the eligibility checks, the consent and Start Exam, then a page that
 * confirms the attempt the server created. Route guards are for usability; the backend checks
 * everything again when the exam is started.
 */
export const studentExamStartModule: FeatureModule = {
  id: 'student-exam-start',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_EXAM_START_ACCESS} />,
      children: [
        {
          path: STUDENT_EXAM_START_PATHS.detailPattern,
          handle: { title: 'Exam', breadcrumb: 'Exam' },
          lazy: async () => ({
            Component: (await import('./pages/ExamStartPage')).ExamStartPage,
          }),
        },
        {
          path: STUDENT_EXAM_START_PATHS.attemptPattern,
          handle: { title: 'Exam attempt', breadcrumb: 'Attempt' },
          lazy: async () => ({
            Component: (await import('./pages/ExamAttemptStartedPage')).ExamAttemptStartedPage,
          }),
        },
      ],
    },
  ],
};
