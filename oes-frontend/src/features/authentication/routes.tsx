import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

/**
 * Sign-in (OES-35), password recovery (R3, R4) and accepting an admin invitation (ADR 0008). Guest routes: signed-in users are
 * redirected to their dashboard (they change their password instead, R5). The reset and
 * invitation links are link routes instead, so their token survives for a signed-in user.
 */
export const authenticationModule: FeatureModule = {
  id: 'authentication',
  routes: [],
  guestRoutes: [
    {
      path: ROUTES.LOGIN,
      handle: { title: 'Sign in' },
      lazy: async () => ({ Component: (await import('./pages/LoginPage')).LoginPage }),
    },
    {
      path: ROUTES.FORGOT_PASSWORD,
      handle: { title: 'Forgot password' },
      lazy: async () => ({
        Component: (await import('./pages/ForgotPasswordPage')).ForgotPasswordPage,
      }),
    },
    {
      path: ROUTES.RESET_PASSWORD_CODE,
      handle: { title: 'Reset password with a code' },
      lazy: async () => ({
        Component: (await import('./pages/ResetWithCodePage')).ResetWithCodePage,
      }),
    },
  ],
  // Opened from emailed links: a signed-in user is asked to sign out, never redirected (M13).
  linkRoutes: [
    {
      path: ROUTES.RESET_PASSWORD,
      handle: { title: 'Reset password' },
      lazy: async () => ({
        Component: (await import('./pages/ResetPasswordPage')).ResetPasswordPage,
      }),
    },
    {
      path: ROUTES.ACCEPT_INVITATION,
      handle: { title: 'Accept invitation' },
      lazy: async () => ({
        Component: (await import('./pages/AcceptInvitationPage')).AcceptInvitationPage,
      }),
    },
  ],
};
