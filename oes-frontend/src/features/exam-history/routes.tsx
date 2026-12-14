import { History } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { EXAM_HISTORY_ACCESS } from './access';
import { EXAM_HISTORY_CONTENT } from './content/exam-history-content';

/** The student's Level 1 attempt history (read-only). The backend scopes it to the session. */
export const examHistoryModule: FeatureModule = {
  id: 'exam-history',
  routes: [
    {
      element: <RequireAccess requirement={EXAM_HISTORY_ACCESS} />,
      children: [
        {
          path: ROUTES.STUDENT_EXAM_HISTORY,
          handle: {
            title: EXAM_HISTORY_CONTENT.pageTitle,
            breadcrumb: EXAM_HISTORY_CONTENT.pageTitle,
          },
          lazy: async () => ({
            Component: (await import('./pages/ExamHistoryPage')).ExamHistoryPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'exam-history',
      label: EXAM_HISTORY_CONTENT.navLabel,
      to: ROUTES.STUDENT_EXAM_HISTORY,
      icon: History,
      access: EXAM_HISTORY_ACCESS,
      order: 18,
    },
  ],
};
