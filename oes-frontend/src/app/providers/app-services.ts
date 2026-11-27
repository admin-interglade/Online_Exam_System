import { apiClient } from '@/services/api/api-client';
import { createQueryClient } from '@/services/api/query-client';
import { installAuthInterceptor, installLoggingInterceptor } from '@/services/interceptors';
import { store } from '@/store';
import { sessionExpired } from '@/store/slices/auth-slice';
import { notificationAdded } from '@/store/slices/notifications-slice';

export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please sign in again.';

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

function handleUnauthorized(): void {
  // Only an existing session can expire; a 401 while signed out is the expected answer.
  if (store.getState().auth.status !== 'authenticated') return;
  store.dispatch(sessionExpired());
  queryClient.clear();
  store.dispatch(
    notificationAdded({
      status: 'warning',
      message: SESSION_EXPIRED_MESSAGE,
      dedupeKey: 'session-expired',
    }),
  );
}

installLoggingInterceptor(apiClient);
installAuthInterceptor(apiClient, { onUnauthorized: handleUnauthorized });
