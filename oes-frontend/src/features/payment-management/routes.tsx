import { BarChart3, Wallet } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import {
  PAYMENT_MANAGEMENT_ACCESS,
  PAYMENT_MANAGEMENT_PATHS,
  REVENUE_REPORT_ACCESS,
} from './access';

/**
 * Payment management, refunds and the revenue report (Organization Admin). Route guards are for
 * usability; the backend authorizes every call and audit-logs refunds.
 */
export const paymentManagementModule: FeatureModule = {
  id: 'payment-management',
  routes: [
    {
      element: <RequireAccess requirement={PAYMENT_MANAGEMENT_ACCESS} />,
      children: [
        {
          path: PAYMENT_MANAGEMENT_PATHS.list,
          handle: { title: 'Payment management', breadcrumb: 'Payments' },
          lazy: async () => ({
            Component: (await import('./pages/PaymentManagementPage')).PaymentManagementPage,
          }),
        },
        {
          path: PAYMENT_MANAGEMENT_PATHS.detailPattern,
          handle: { title: 'Payment', breadcrumb: 'Payment' },
          lazy: async () => ({
            Component: (await import('./pages/AdminPaymentDetailsPage')).AdminPaymentDetailsPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={REVENUE_REPORT_ACCESS} />,
      children: [
        {
          path: PAYMENT_MANAGEMENT_PATHS.revenue,
          handle: { title: 'Revenue report', breadcrumb: 'Revenue report' },
          lazy: async () => ({
            Component: (await import('./pages/RevenueReportPage')).RevenueReportPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'payment-management',
      label: 'Payments',
      to: PAYMENT_MANAGEMENT_PATHS.list,
      icon: Wallet,
      access: PAYMENT_MANAGEMENT_ACCESS,
      order: 60,
    },
    {
      id: 'revenue-report',
      label: 'Revenue report',
      to: PAYMENT_MANAGEMENT_PATHS.revenue,
      icon: BarChart3,
      access: REVENUE_REPORT_ACCESS,
      order: 75,
    },
  ],
};
