import { useMutation, useQueryClient } from '@tanstack/react-query';

import { authService, SESSION_QUERY_KEY } from '@/services/auth/auth-service';
import { pendingSignOut } from '@/services/auth/pending-sign-out';
import { broadcastSession } from '@/services/auth/session-channel';
import { useAppDispatch } from '@/store/hooks';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type LoginRequest } from '@/types/auth';

/**
 * Signs in. On success the backend has set the HttpOnly session cookies; this stores only the
 * non-secret user profile and session policy. Guest routes then redirect to the dashboard on
 * their own. Never retried automatically: every attempt counts toward the account lockout.
 */
export function useLogin() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: LoginRequest) => authService.login(request),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: (user) => {
      // Signing in revoked any session this browser still held (rotation on login), so an
      // unconfirmed earlier sign-out is complete.
      pendingSignOut.clear();
      queryClient.setQueryData(SESSION_QUERY_KEY, user);
      dispatch(sessionEstablished(user));
      broadcastSession({ type: 'signed-in' });
    },
  });
}
