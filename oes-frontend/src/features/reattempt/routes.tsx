import { RotateCcw } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { REATTEMPT_ACCESS } from './access';
import { REATTEMPT_CONTENT } from './content/reattempt-content';

/**
 * The student's Level 1 re-attempt page. Route guards are for usability; the backend decides
 * eligibility again on every registration.
 */
export const reattemptModule: FeatureModule = {
  id: 'reattempt',
  routes: [
    {
      element: <RequireAccess requirement={REATTEMPT_ACCESS} />,
      children: [
        {
          path: ROUTES.STUDENT_REATTEMPT,
          handle: {
            title: REATTEMPT_CONTENT.pageTitle,
            breadcrumb: REATTEMPT_CONTENT.navLabel,
          },
          lazy: async () => ({
            Component: (await import('./pages/ReattemptPage')).ReattemptPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'reattempt',
      label: REATTEMPT_CONTENT.navLabel,
      to: ROUTES.STUDENT_REATTEMPT,
      icon: RotateCcw,
      access: REATTEMPT_ACCESS,
      order: 17,
    },
  ],
};
