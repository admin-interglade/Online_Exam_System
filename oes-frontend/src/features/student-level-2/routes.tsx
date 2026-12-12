import { Trophy } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_LEVEL_ACCESS, STUDENT_LEVEL_PATHS } from './access';

/**
 * The student's next-level invitation (Level 2). Route guards are for usability; the backend
 * decides eligibility again when the exam is started.
 */
export const studentLevel2Module: FeatureModule = {
  id: 'student-level-2',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_LEVEL_ACCESS} />,
      children: [
        {
          path: STUDENT_LEVEL_PATHS.level2,
          handle: { title: 'Level 2', breadcrumb: 'Level 2' },
          lazy: async () => ({
            Component: (await import('./pages/Level2Page')).Level2Page,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-level-2',
      label: 'Level 2',
      to: STUDENT_LEVEL_PATHS.level2,
      icon: Trophy,
      access: STUDENT_LEVEL_ACCESS,
      order: 14,
    },
  ],
};
