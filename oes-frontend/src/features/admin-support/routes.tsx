import { LifeBuoy } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { SUPPORT_PATHS, SUPPORT_READ } from './access';

/**
 * Admin support: look up a student's attempts and one attempt's timeline. Route guards and the
 * navigation entry are for usability; the backend authorizes every call.
 */
export const adminSupportModule: FeatureModule = {
  id: 'admin-support',
  routes: [
    {
      element: <RequireAccess requirement={SUPPORT_READ} />,
      children: [
        {
          path: SUPPORT_PATHS.search,
          handle: { title: 'Support', breadcrumb: 'Support' },
          lazy: async () => ({
            Component: (await import('./pages/SupportSearchPage')).SupportSearchPage,
          }),
        },
        {
          path: SUPPORT_PATHS.timelinePattern,
          handle: { title: 'Attempt timeline', breadcrumb: 'Attempt timeline' },
          lazy: async () => ({
            Component: (await import('./pages/AttemptTimelinePage')).AttemptTimelinePage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'admin-support',
      label: 'Support',
      to: SUPPORT_PATHS.search,
      icon: LifeBuoy,
      access: SUPPORT_READ,
      order: 95,
    },
  ],
};
