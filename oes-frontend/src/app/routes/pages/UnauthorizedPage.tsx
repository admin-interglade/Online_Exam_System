import { useNavigate } from 'react-router';
import { LayoutDashboard, LogOut, ShieldAlert } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';
import { useLogout } from '@/hooks/use-logout';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import styles from './PlaceholderPage.module.css';

/**
 * 403 page, rendered inside the signed-in shell so the sidebar and header stay available.
 *
 * "Back to dashboard" is offered only when the user has a dashboard: DashboardRedirect sends
 * users without one here, so the button would just bounce back. They get "Sign out" instead.
 */
export function UnauthorizedPage() {
  const navigate = useNavigate();
  const user = useAppSelector(selectCurrentUser);
  const { logout, isLoggingOut } = useLogout();
  const hasDashboard = Boolean(user?.dashboard);

  return (
    <div className={styles.centered}>
      <EmptyState
        icon={ShieldAlert}
        title="Access denied"
        description="You do not have permission to view this page. Contact your administrator if you think this is a mistake."
        action={
          hasDashboard ? (
            <Button
              leadingIcon={<LayoutDashboard aria-hidden="true" />}
              onClick={() => void navigate(ROUTES.DASHBOARD)}
            >
              Back to dashboard
            </Button>
          ) : (
            <Button
              leadingIcon={<LogOut aria-hidden="true" />}
              loading={isLoggingOut}
              onClick={() => void logout()}
            >
              Sign out
            </Button>
          )
        }
      />
    </div>
  );
}
