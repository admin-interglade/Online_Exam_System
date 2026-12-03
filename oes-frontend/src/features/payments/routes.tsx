import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';

/** Registration-fee payment page. Hosted checkouts return the student here. */
export const REGISTRATION_PAYMENT_PATH = '/app/student/payment';

/**
 * Students with `payments:read`. Pay Now additionally needs `payments:create`. Usability only:
 * the backend authorizes and scopes every payment request itself.
 */
export const paymentsModule: FeatureModule = {
  id: 'payments',
  routes: [
    {
      element: (
        <RequireAccess
          requirement={{ anyRole: [ROLES.STUDENT], allPermissions: ['payments:read'] }}
        />
      ),
      children: [
        {
          path: REGISTRATION_PAYMENT_PATH,
          handle: { title: 'Registration fee', breadcrumb: 'Registration fee' },
          lazy: async () => ({
            Component: (await import('./pages/RegistrationPaymentPage')).RegistrationPaymentPage,
          }),
        },
      ],
    },
  ],
};
