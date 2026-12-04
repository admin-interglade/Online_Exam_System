import { Wallet } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { FEE_CONFIGURATION_PATHS, FEE_CONFIGURATION_VIEW } from './access';

/**
 * Registration fee and coupon configuration (Organization Admin, Portal Admin). Viewing needs
 * `configuration:read`; changes need `configuration:manage`. Route guards are for usability;
 * the backend authorizes and audit-logs every change.
 */
export const feeConfigurationModule: FeatureModule = {
  id: 'fee-configuration',
  routes: [
    {
      element: <RequireAccess requirement={FEE_CONFIGURATION_VIEW} />,
      children: [
        {
          path: FEE_CONFIGURATION_PATHS.fees,
          handle: { title: 'Registration fees', breadcrumb: 'Registration fees' },
          lazy: async () => ({
            Component: (await import('./pages/FeeConfigurationsPage')).FeeConfigurationsPage,
          }),
        },
        {
          path: FEE_CONFIGURATION_PATHS.coupons,
          handle: { title: 'Coupons', breadcrumb: 'Coupons' },
          lazy: async () => ({
            Component: (await import('./pages/CouponsPage')).CouponsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'fee-configuration',
      label: 'Fees and coupons',
      to: FEE_CONFIGURATION_PATHS.fees,
      icon: Wallet,
      access: FEE_CONFIGURATION_VIEW,
      order: 65,
    },
  ],
};
