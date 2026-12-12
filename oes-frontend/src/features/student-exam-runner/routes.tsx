import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_EXAM_RUNNER_ACCESS } from './access';
import { STUDENT_EXAM_RUNNER_PATHS } from './paths';

/**
 * The exam screen: questions, palette, server-synchronised timer, autosave and submit. Route
 * guards are for usability; the backend decides on every call.
 */
export const studentExamRunnerModule: FeatureModule = {
  id: 'student-exam-runner',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_EXAM_RUNNER_ACCESS} />,
      children: [
        {
          path: STUDENT_EXAM_RUNNER_PATHS.attemptPattern,
          handle: { title: 'Exam', breadcrumb: 'Exam' },
          lazy: async () => ({
            Component: (await import('./pages/ExamRunnerPage')).ExamRunnerPage,
          }),
        },
        {
          path: STUDENT_EXAM_RUNNER_PATHS.resultPattern,
          handle: { title: 'Exam result', breadcrumb: 'Result' },
          lazy: async () => ({
            Component: (await import('./pages/ExamResultPage')).ExamResultPage,
          }),
        },
        {
          path: STUDENT_EXAM_RUNNER_PATHS.receiptPattern,
          handle: { title: 'Submission receipt', breadcrumb: 'Receipt' },
          lazy: async () => ({
            Component: (await import('./pages/ExamReceiptPage')).ExamReceiptPage,
          }),
        },
      ],
    },
  ],
};
