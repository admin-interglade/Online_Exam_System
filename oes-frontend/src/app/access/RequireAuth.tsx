import { Navigate, Outlet, useLocation } from 'react-router';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { useAppSelector } from '@/store/hooks';
import { selectSessionEndReason, selectSessionStatus } from '@/store/slices/auth-slice';

/**
 * Route element that renders child routes only for an authenticated session and otherwise
 * redirects to the login page, remembering where the user was going. Because every protected
 * page sits under it, ending the session (logout, expiry, inactivity, another tab signing out)
 * removes the page and its data from the screen at once.
 */
export function RequireAuth() {
  const status = useAppSelector(selectSessionStatus);
  const endReason = useAppSelector(selectSessionEndReason);
  const location = useLocation();

  if (status === 'authenticated') return <Outlet />;

  // After an explicit sign-out, don't offer to return to the page that was open.
  const signedOut = endReason === 'signed-out' || endReason === 'password-changed';
  const state: LoginRedirectState = {
    ...(signedOut ? {} : { from: `${location.pathname}${location.search}` }),
    reason: endReason ?? (status === 'expired' ? 'expired' : 'unauthenticated'),
  };
  return <Navigate to={ROUTES.LOGIN} replace state={state} />;
}
