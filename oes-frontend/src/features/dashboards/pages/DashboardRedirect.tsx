import { Navigate } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import { DASHBOARDS } from '../dashboard-config';

/**
 * `/app/dashboard`: opens the dashboard the backend assigned. Without a supported role the user
 * gets the access-denied page, never a guess.
 */
export function DashboardRedirect() {
  const user = useAppSelector(selectCurrentUser);
  const dashboard = user?.dashboard ? DASHBOARDS[user.dashboard] : null;
  return <Navigate to={dashboard?.path ?? ROUTES.UNAUTHORIZED} replace />;
}
