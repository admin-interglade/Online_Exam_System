import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';

import { ROUTES } from '@/app/routes/paths';
import { authService } from '@/services/auth/auth-service';
import { useAppDispatch } from '@/store/hooks';
import { sessionCleared } from '@/store/slices/auth-slice';
import { notificationsCleared } from '@/store/slices/notifications-slice';

import { useNotify } from './use-notify';

/**
 * Signs the user out: ends the server session, then always clears local session state and
 * cached server data — even if the server call fails — so no user data stays on screen.
 */
export function useLogout(): { logout: () => Promise<void>; isLoggingOut: boolean } {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const notify = useNotify();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const logout = useCallback(async () => {
    setIsLoggingOut(true);
    let failure: unknown = null;
    try {
      await authService.logout();
    } catch (error: unknown) {
      failure = error;
    } finally {
      dispatch(sessionCleared());
      dispatch(notificationsCleared());
      queryClient.clear();
      setIsLoggingOut(false);
      await navigate(ROUTES.LOGIN, { replace: true });
    }
    if (failure) notify.warning('You have been signed out on this device.');
  }, [dispatch, navigate, notify, queryClient]);

  return { logout, isLoggingOut };
}
