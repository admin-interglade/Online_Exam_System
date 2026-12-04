import { FileSpreadsheet } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { FINANCIAL_REPORTS_PATH } from './paths';

/**
 * Financial reports for Organization Admins. Usability only: the backend authorizes every call
 * (same requirement) and takes the organization from the session.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['organization-admin-dashboard:view', 'payments:read', 'reports:read'],
};

export const financialReportsModule: FeatureModule = {
  id: 'financial-reports',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: FINANCIAL_REPORTS_PATH,
          handle: { title: 'Financial reports', breadcrumb: 'Financial reports' },
          lazy: async () => ({
            Component: (await import('./FinancialReportsPage')).FinancialReportsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'financial-reports',
      label: 'Financial reports',
      to: FINANCIAL_REPORTS_PATH,
      icon: FileSpreadsheet,
      access: ACCESS,
      order: 25.5,
    },
  ],
};
