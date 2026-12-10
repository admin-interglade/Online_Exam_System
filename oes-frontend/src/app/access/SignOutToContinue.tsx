import { Outlet, useNavigate } from 'react-router';
import { LogOut } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';
import { useLogout } from '@/hooks/use-logout';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser, selectIsAuthenticated } from '@/store/slices/auth-slice';

/**
 * Route element for pages opened from an emailed link that carries a one-time token
 * (password reset, admin invitation). Unlike GuestOnly it never redirects: redirecting a
 * signed-in user would drop the token from the URL and waste the link.
 *
 * Signed out → the page renders as usual. Signed in → the page is NOT mounted yet (the pages
 * strip the token from the address bar when they mount) and the user is asked to sign out
 * first. Signing out here keeps the current URL, so the page then opens with its token intact.
 */
export function SignOutToContinue() {
  const isAuthenticated = useAppSelector(selectIsAuthenticated);
  const user = useAppSelector(selectCurrentUser);
  const navigate = useNavigate();
  const { logout, isLoggingOut } = useLogout({ redirectToLogin: false });

  if (!isAuthenticated) return <Outlet />;

  return (
    <EmptyState
      icon={LogOut}
      title="Sign out to continue"
      description={
        <>
          You are signed in{user ? ` as ${user.displayName}` : ''}. This link is for setting the
          password of an account, so it only works when you are signed out. Sign out to continue, or
          go back to your dashboard and keep the link for later.
        </>
      }
      action={
        <>
          <Button onClick={() => void logout()} loading={isLoggingOut}>
            Sign out and continue
          </Button>
          <Button variant="tertiary" onClick={() => void navigate(ROUTES.DASHBOARD)}>
            Back to dashboard
          </Button>
        </>
      }
    />
  );
}
