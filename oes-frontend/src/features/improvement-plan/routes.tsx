import { Sprout } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { IMPROVEMENT_PLAN_ACCESS } from './access';
import { PLAN_CONTENT } from './content/improvement-plan-content';

/**
 * The student's personalised improvement plan. Route guards are for usability; the backend
 * returns only the signed-in student's own plans.
 */
export const improvementPlanModule: FeatureModule = {
  id: 'improvement-plan',
  routes: [
    {
      element: <RequireAccess requirement={IMPROVEMENT_PLAN_ACCESS} />,
      children: [
        {
          path: ROUTES.STUDENT_IMPROVEMENT_PLAN,
          handle: { title: PLAN_CONTENT.pageTitle, breadcrumb: PLAN_CONTENT.pageTitle },
          lazy: async () => ({
            Component: (await import('./pages/ImprovementPlanPage')).ImprovementPlanPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'improvement-plan',
      label: PLAN_CONTENT.navLabel,
      to: ROUTES.STUDENT_IMPROVEMENT_PLAN,
      icon: Sprout,
      access: IMPROVEMENT_PLAN_ACCESS,
      order: 16,
    },
  ],
};
