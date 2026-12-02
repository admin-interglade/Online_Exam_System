import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

/** Sign-in (OES-35). A guest route: signed-in users are redirected to their dashboard. */
export const authenticationModule: FeatureModule = {
  id: 'authentication',
  routes: [],
  guestRoutes: [
    {
      path: ROUTES.LOGIN,
      handle: { title: 'Sign in' },
      lazy: async () => ({ Component: (await import('./pages/LoginPage')).LoginPage }),
    },
  ],
};
