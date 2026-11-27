import { Navigate, Outlet, useLocation } from 'react-router';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { useAppSelector } from '@/store/hooks';
import { selectSessionStatus } from '@/store/slices/auth-slice';

/**
 * Route element that renders child routes only for an authenticated session and otherwise
 * redirects to the login page, remembering where the user was going.
 */
export function RequireAuth() {
  const status = useAppSelector(selectSessionStatus);
  const location = useLocation();

  if (status === 'authenticated') return <Outlet />;

  const state: LoginRedirectState = {
    from: `${location.pathname}${location.search}`,
    reason: status === 'expired' ? 'expired' : 'unauthenticated',
  };
  return <Navigate to={ROUTES.LOGIN} replace state={state} />;
}
