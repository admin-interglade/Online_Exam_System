import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { endSession } from '@/app/providers/app-services';
import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { authService } from '@/services/auth/auth-service';
import { pendingSignOut } from '@/services/auth/pending-sign-out';

import { useNotify } from './use-notify';

export const SIGN_OUT_UNCONFIRMED_MESSAGE =
  "We couldn't reach the server to end your session, so it may still be active. We'll finish signing you out when this app can reach the server again. On a shared computer, close the browser now.";

/**
 * Signs the user out.
 *
 * 1. Asks the server to revoke the session (one retry on network or server failure).
 * 2. Always clears the user, cached server data and toasts in this tab and in the browser's
 *    other tabs, so no personal data stays on screen, whatever the server answered.
 * 3. Never pretends the server revoked the session when it did not confirm: the user is told,
 *    and the server sign-out is retried before anything else when the app next starts.
 */
export interface UseLogoutOptions {
  /**
   * Go to the login page once signed out (default). Pass `false` to stay on the current URL,
   * e.g. a password-reset or invitation link whose token must survive the sign-out.
   */
  redirectToLogin?: boolean;
}

export function useLogout({ redirectToLogin = true }: UseLogoutOptions = {}): {
  logout: () => Promise<void>;
  isLoggingOut: boolean;
} {
  const navigate = useNavigate();
  const notify = useNotify();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const busy = useRef(false);

  const logout = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setIsLoggingOut(true);
    try {
      const confirmed = await authService.logoutConfirmed();
      if (confirmed) pendingSignOut.clear();
      else pendingSignOut.set();
      endSession('signed-out');
      if (redirectToLogin) {
        await navigate(ROUTES.LOGIN, {
          replace: true,
          state: { reason: 'signed-out' } satisfies LoginRedirectState,
        });
      }
      if (!confirmed) {
        notify.warning(SIGN_OUT_UNCONFIRMED_MESSAGE, { dedupeKey: 'sign-out-unconfirmed' });
      }
    } finally {
      busy.current = false;
      setIsLoggingOut(false);
    }
  }, [navigate, notify, redirectToLogin]);

  return { logout, isLoggingOut };
}
