import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { EXAM_EVALUATION_PATHS, EXAM_EVALUATION_READ } from './access';

/**
 * Exam evaluation for central admins: queue, ranking, publication and re-evaluation of one exam.
 * Route guards are for usability; the backend authorizes every call.
 */
export const examEvaluationModule: FeatureModule = {
  id: 'exam-evaluation',
  routes: [
    {
      element: <RequireAccess requirement={EXAM_EVALUATION_READ} />,
      children: [
        {
          path: EXAM_EVALUATION_PATHS.pattern,
          handle: { title: 'Exam evaluation', breadcrumb: 'Evaluation' },
          lazy: async () => ({
            Component: (await import('./pages/ExamEvaluationPage')).ExamEvaluationPage,
          }),
        },
      ],
    },
  ],
};
