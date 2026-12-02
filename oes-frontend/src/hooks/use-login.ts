import { useMutation, useQueryClient } from '@tanstack/react-query';

import { authService, SESSION_QUERY_KEY } from '@/services/auth/auth-service';
import { useAppDispatch } from '@/store/hooks';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type LoginRequest } from '@/types/auth';

/**
 * Signs in. On success the backend has set the HttpOnly session cookie; this stores only the
 * non-secret user profile. Guest routes then redirect to the dashboard on their own.
 * Never retried automatically: every attempt counts toward the account lockout.
 */
export function useLogin() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: LoginRequest) => authService.login(request),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: (user) => {
      queryClient.setQueryData(SESSION_QUERY_KEY, user);
      dispatch(sessionEstablished(user));
    },
  });
}
