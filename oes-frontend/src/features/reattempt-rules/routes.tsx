import { SlidersHorizontal } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { REATTEMPT_RULES_READ } from './access';
import { RULES_CONTENT } from './content/reattempt-rules-content';

/**
 * Admin: Level 1 re-attempt rules. Viewing needs `reattempt-rules:read`; saving needs
 * `reattempt-rules:manage`. Route guards are for usability; the backend authorizes every call.
 */
export const reattemptRulesModule: FeatureModule = {
  id: 'reattempt-rules',
  routes: [
    {
      element: <RequireAccess requirement={REATTEMPT_RULES_READ} />,
      children: [
        {
          path: ROUTES.REATTEMPT_RULES,
          handle: { title: RULES_CONTENT.pageTitle, breadcrumb: RULES_CONTENT.pageTitle },
          lazy: async () => ({
            Component: (await import('./pages/ReattemptRulesPage')).ReattemptRulesPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'reattempt-rules',
      label: RULES_CONTENT.navLabel,
      to: ROUTES.REATTEMPT_RULES,
      icon: SlidersHorizontal,
      access: REATTEMPT_RULES_READ,
      order: 66,
    },
  ],
};
