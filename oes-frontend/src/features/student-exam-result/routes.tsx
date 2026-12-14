import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_EXAM_RESULT_ACCESS, STUDENT_REATTEMPT_ACCESS } from './access';
import { STUDENT_EXAM_RESULT_PATHS, STUDENT_EXAM_RUNNER_PATHS } from './paths';

/**
 * The student's published exam result (oes-backend docs/student-result-api.md) and the Level 1
 * re-attempt registration it links to. Route guards are for usability; the backend checks role,
 * attempt ownership and publication on every call.
 */
export const studentExamResultModule: FeatureModule = {
  id: 'student-exam-result',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_EXAM_RESULT_ACCESS} />,
      children: [
        {
          path: STUDENT_EXAM_RUNNER_PATHS.resultPattern,
          handle: { title: 'My exam result', breadcrumb: 'Result' },
          lazy: async () => ({
            Component: (await import('./pages/StudentResultPage')).StudentResultPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={STUDENT_REATTEMPT_ACCESS} />,
      children: [
        {
          path: STUDENT_EXAM_RESULT_PATHS.level1Reattempt,
          handle: { title: 'Register for re-attempt', breadcrumb: 'Re-attempt' },
          lazy: async () => ({
            Component: (await import('./pages/ReattemptPage')).ReattemptPage,
          }),
        },
      ],
    },
  ],
};
