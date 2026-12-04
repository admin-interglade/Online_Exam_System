import { Scale } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { RECONCILIATION_ACCESS, RECONCILIATION_PATHS } from './access';

/**
 * Payment reconciliation for the Organization Admin (ticket "Payment webhooks and daily
 * reconciliation"). Route guards are for usability; the backend authorizes every call.
 * The run route is also the target for reconciliation alerts that link to a run.
 */
export const paymentReconciliationModule: FeatureModule = {
  id: 'payment-reconciliation',
  routes: [
    {
      element: <RequireAccess requirement={RECONCILIATION_ACCESS} />,
      children: [
        {
          path: RECONCILIATION_PATHS.dashboard,
          handle: { title: 'Payment reconciliation', breadcrumb: 'Payment reconciliation' },
          lazy: async () => ({
            Component: (await import('./pages/ReconciliationDashboardPage'))
              .ReconciliationDashboardPage,
          }),
        },
        {
          path: RECONCILIATION_PATHS.runPattern,
          handle: { title: 'Reconciliation run', breadcrumb: 'Reconciliation run' },
          lazy: async () => ({
            Component: (await import('./pages/ReconciliationRunPage')).ReconciliationRunPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'payment-reconciliation',
      label: 'Payment reconciliation',
      to: RECONCILIATION_PATHS.dashboard,
      icon: Scale,
      access: RECONCILIATION_ACCESS,
      order: 70,
    },
  ],
};
