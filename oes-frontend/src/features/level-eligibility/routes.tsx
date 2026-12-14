import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { LEVEL_ELIGIBILITY_PATHS, LEVEL_ELIGIBILITY_READ } from './access';

/**
 * Level eligibility for central admins: who may take an exam, with exceptional grants, revokes
 * and a sync. Route guards are for usability; the backend authorizes every call.
 */
export const levelEligibilityModule: FeatureModule = {
  id: 'level-eligibility',
  routes: [
    {
      element: <RequireAccess requirement={LEVEL_ELIGIBILITY_READ} />,
      children: [
        {
          path: LEVEL_ELIGIBILITY_PATHS.pattern,
          handle: { title: 'Level eligibility', breadcrumb: 'Eligibility' },
          lazy: async () => ({
            Component: (await import('./pages/LevelEligibilityPage')).LevelEligibilityPage,
          }),
        },
      ],
    },
  ],
};
