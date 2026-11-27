import { Navigate, Outlet, useLocation } from 'react-router';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { useAppSelector } from '@/store/hooks';
import { selectIsAuthenticated } from '@/store/slices/auth-slice';

/** Route element for pages only signed-out users should see (e.g. login). */
export function GuestOnly() {
  const isAuthenticated = useAppSelector(selectIsAuthenticated);
  const location = useLocation();
  if (!isAuthenticated) return <Outlet />;

  const state = location.state as LoginRedirectState | null;
  // Only follow in-app paths so a crafted `from` cannot redirect off-site.
  const target = state?.from?.startsWith('/') && !state.from.startsWith('//') ? state.from : null;
  return <Navigate to={target ?? ROUTES.DASHBOARD} replace />;
}
