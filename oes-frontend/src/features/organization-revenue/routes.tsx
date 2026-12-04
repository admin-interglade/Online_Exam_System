import { IndianRupee } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { ORGANIZATION_REVENUE_PATH } from './paths';

/**
 * Revenue dashboard for Organization Admins. Usability only: the backend authorizes every call
 * and takes the organization from the session.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['organization-admin-dashboard:view', 'payments:read'],
};

export const organizationRevenueModule: FeatureModule = {
  id: 'organization-revenue',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: ORGANIZATION_REVENUE_PATH,
          handle: { title: 'Revenue', breadcrumb: 'Revenue' },
          lazy: async () => ({
            Component: (await import('./OrganizationRevenuePage')).OrganizationRevenuePage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'organization-revenue',
      label: 'Revenue',
      to: ORGANIZATION_REVENUE_PATH,
      icon: IndianRupee,
      access: ACCESS,
      order: 25,
    },
  ],
};
