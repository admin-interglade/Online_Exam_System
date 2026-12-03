import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

/**
 * Account security (R5, ADR 0007) for every signed-in role. Reached from the account menu,
 * not the sidebar. The backend authorizes change-password with the session itself.
 */
export const accountModule: FeatureModule = {
  id: 'account',
  routes: [
    {
      path: ROUTES.ACCOUNT_SECURITY,
      handle: { title: 'Account security', breadcrumb: 'Account security' },
      lazy: async () => ({
        Component: (await import('./pages/AccountSecurityPage')).AccountSecurityPage,
      }),
    },
  ],
};
