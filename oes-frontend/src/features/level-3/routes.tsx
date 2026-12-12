import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { LEVEL_3_PATHS, LEVEL_3_READ } from './access';

/**
 * Level 3 for central admins: shortlist, venues and slots, allocations and admit cards. Route
 * guards are for usability; the backend authorizes every call.
 */
export const level3Module: FeatureModule = {
  id: 'level-3',
  routes: [
    {
      element: <RequireAccess requirement={LEVEL_3_READ} />,
      children: [
        {
          path: LEVEL_3_PATHS.pattern,
          handle: { title: 'Level 3', breadcrumb: 'Level 3' },
          lazy: async () => ({
            Component: (await import('./pages/Level3Page')).Level3Page,
          }),
        },
      ],
    },
  ],
};
