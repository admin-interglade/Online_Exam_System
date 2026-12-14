import { Receipt } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { registerPaymentGateway } from '@/services/payments/gateway-port';
import { type AccessRequirement } from '@/types/auth';

import { PAYMENT_HISTORY_PATH, REGISTRATION_PAYMENT_PATH } from './paths';

/**
 * Lets other features (the Level 1 re-attempt) open this feature's gateway checkout through the
 * services layer instead of importing it. Loaded on first use, so the gateway code stays out of
 * the main bundle.
 */
registerPaymentGateway(async () => (await import('./gateways')).paymentGateway);

const STUDENT_PAYMENTS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['payments:read'],
};

/**
 * Student payments: the registration-fee page and the payment history with receipts. Needs
 * `payments:read`; Pay Now additionally needs `payments:create`. Usability only: the backend
 * authorizes and scopes every payment request to the signed-in student.
 */
export const paymentsModule: FeatureModule = {
  id: 'payments',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_PAYMENTS_ACCESS} />,
      children: [
        {
          path: REGISTRATION_PAYMENT_PATH,
          handle: { title: 'Registration fee', breadcrumb: 'Registration fee' },
          lazy: async () => ({
            Component: (await import('./pages/RegistrationPaymentPage')).RegistrationPaymentPage,
          }),
        },
        {
          path: PAYMENT_HISTORY_PATH,
          handle: { title: 'Payment history', breadcrumb: 'Payment history' },
          lazy: async () => ({
            Component: (await import('./pages/PaymentHistoryPage')).PaymentHistoryPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'payment-history',
      label: 'Payments',
      to: PAYMENT_HISTORY_PATH,
      icon: Receipt,
      access: STUDENT_PAYMENTS_ACCESS,
      order: 40,
    },
  ],
};
