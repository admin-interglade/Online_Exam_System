import { apiClient } from '@/services/api/api-client';
import { createQueryClient } from '@/services/api/query-client';
import { authService, SESSION_QUERY_KEY } from '@/services/auth/auth-service';
import { broadcastSession } from '@/services/auth/session-channel';
import {
  installAuthInterceptor,
  installDeviceFingerprintInterceptor,
  installLoggingInterceptor,
} from '@/services/interceptors';
import { store } from '@/store';
import { sessionCleared, sessionExpired, sessionRefreshed } from '@/store/slices/auth-slice';
import { notificationAdded, notificationsCleared } from '@/store/slices/notifications-slice';
import { type SessionEndReason } from '@/types/auth';

export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please sign in again.';
export const SESSION_IDLE_MESSAGE =
  'You were signed out because you were inactive for a while. Please sign in again.';

/**
 * Wires the framework-agnostic API layer to the store. Lives in app/ so services/ and
 * store/ never import each other. Runs once at module load.
 */
export const queryClient = createQueryClient({
  onError: (error) => {
    store.dispatch(
      notificationAdded({
        status: 'error',
        message: error.userMessage,
        dedupeKey: `api:${error.kind}`,
      }),
    );
  },
});

/**
 * Ends the session in this tab: drops the user, every cached server response (React Query)
 * and every toast, so no personal data stays on screen or in memory. Protected routes then
 * redirect to the login page on their own (RequireAuth). Unless `broadcast` is false, other
 * tabs of this browser do the same: they share the session cookies.
 *
 * This is local cleanup only. Server-side revocation is the logout API's job.
 */
export function endSession(reason: SessionEndReason, options: { broadcast?: boolean } = {}) {
  const wasAuthenticated = store.getState().auth.status === 'authenticated';
  if (reason === 'expired' || reason === 'idle') store.dispatch(sessionExpired(reason));
  else store.dispatch(sessionCleared(reason));
  queryClient.cancelQueries().catch(() => undefined);
  queryClient.clear();
  store.dispatch(notificationsCleared());
  if (wasAuthenticated && options.broadcast !== false) broadcastSession({ type: 'signed-out' });
}

/**
 * Confirms the session with the backend, renewing an expired access token from the refresh
 * cookie (ADR 0007). `true`: still valid (fresh policy stored); `false`: ended. Throws on a
 * network or server failure, which says nothing about the session.
 */
export async function refreshSession(): Promise<boolean> {
  const user = await authService.fetchSession();
  if (!user) return false;
  queryClient.setQueryData(SESSION_QUERY_KEY, user);
  store.dispatch(sessionRefreshed(user));
  return true;
}

function handleUnauthorized(): void {
  // Only an existing session can expire; a 401 while signed out is the expected answer.
  if (store.getState().auth.status !== 'authenticated') return;
  endSession('expired');
  store.dispatch(
    notificationAdded({
      status: 'warning',
      message: SESSION_EXPIRED_MESSAGE,
      dedupeKey: 'session-expired',
    }),
  );
}

installLoggingInterceptor(apiClient);
installDeviceFingerprintInterceptor(apiClient);
installAuthInterceptor(apiClient, { refresh: refreshSession, onUnauthorized: handleUnauthorized });
