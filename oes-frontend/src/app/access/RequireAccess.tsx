import { Navigate, Outlet } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { useAccess } from '@/hooks/use-access';
import { type AccessRequirement } from '@/types/auth';

export interface RequireAccessProps {
  requirement: AccessRequirement;
}

/**
 * Route element that renders child routes only when the user meets `requirement`, and
 * otherwise sends them to the 403 page. Nest it inside RequireAuth.
 * Usability only: the backend must reject unauthorized API calls on its own.
 *
 * @example { element: <RequireAccess requirement={{ anyRole: [ROLES.SCHOOL_ADMIN] }} />, children: [...] }
 */
export function RequireAccess({ requirement }: RequireAccessProps) {
  const can = useAccess();
  return can(requirement) ? <Outlet /> : <Navigate to={ROUTES.UNAUTHORIZED} replace />;
}
