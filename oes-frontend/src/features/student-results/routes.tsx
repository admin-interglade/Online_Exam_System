import { ClipboardList } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_RESULTS_ACCESS } from './access';
import { STUDENT_RESULTS_PATH } from './paths';

/**
 * The student's previous results: the one results page, listing completed practice tests with
 * links to each scorecard and review. Route guards are for usability; the backend returns only
 * the signed-in student's attempts.
 */
export const studentResultsModule: FeatureModule = {
  id: 'student-results',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_RESULTS_ACCESS} />,
      children: [
        {
          path: STUDENT_RESULTS_PATH,
          handle: { title: 'Practice history', breadcrumb: 'Practice history' },
          lazy: async () => ({
            Component: (await import('./pages/StudentResultsPage')).StudentResultsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-results',
      label: 'Practice history',
      to: STUDENT_RESULTS_PATH,
      icon: ClipboardList,
      access: STUDENT_RESULTS_ACCESS,
      order: 13,
    },
  ],
};
