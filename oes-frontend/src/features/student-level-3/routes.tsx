import { MapPin } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { LEVEL_3_PATHS, STUDENT_LEVEL_3_ACCESS } from '@/features/level-3/access';

/** The student's Level 3 in-person exam. The backend decides eligibility on every call. */
export const studentLevel3Module: FeatureModule = {
  id: 'student-level-3',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_LEVEL_3_ACCESS} />,
      children: [
        {
          path: LEVEL_3_PATHS.student,
          handle: { title: 'Level 3', breadcrumb: 'Level 3' },
          lazy: async () => ({
            Component: (await import('./pages/StudentLevel3Page')).StudentLevel3Page,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-level-3',
      label: 'Level 3',
      to: LEVEL_3_PATHS.student,
      icon: MapPin,
      access: STUDENT_LEVEL_3_ACCESS,
      order: 15,
    },
  ],
};
