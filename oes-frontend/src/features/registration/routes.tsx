import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { REGISTRATION_PATHS } from './paths';

/**
 * Student self-registration (OES-33) and contact verification (OES-34). Guest routes:
 * signed-in users are redirected away. Public pages link here through ROUTES.REGISTER.
 */
export const registrationModule: FeatureModule = {
  id: 'registration',
  routes: [],
  guestRoutes: [
    {
      path: ROUTES.REGISTER,
      handle: { title: 'Student registration', wideCard: true },
      lazy: async () => ({ Component: (await import('./pages/RegisterPage')).RegisterPage }),
    },
    {
      path: REGISTRATION_PATHS.VERIFY,
      handle: { title: 'Verify your contact details', wideCard: true },
      lazy: async () => ({
        Component: (await import('./pages/VerifyContactPage')).VerifyContactPage,
      }),
    },
  ],
};
