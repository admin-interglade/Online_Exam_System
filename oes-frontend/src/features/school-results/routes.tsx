import { FileBarChart } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { SCHOOL_RESULTS_PATH } from './paths';

/**
 * School Results and Reports for School Admins (`results:read` + `reports:read`, school-scoped).
 * Usability only: the backend authorizes every call and takes the school from the session.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.SCHOOL_ADMIN],
  allPermissions: ['results:read', 'reports:read'],
};

export const schoolResultsModule: FeatureModule = {
  id: 'school-results',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: SCHOOL_RESULTS_PATH,
          handle: { title: 'Results and reports', breadcrumb: 'Results and reports' },
          lazy: async () => ({
            Component: (await import('./SchoolResultsPage')).SchoolResultsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'school-results',
      label: 'Results and reports',
      to: SCHOOL_RESULTS_PATH,
      icon: FileBarChart,
      access: ACCESS,
      order: 30,
    },
  ],
};
