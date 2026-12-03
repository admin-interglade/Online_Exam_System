import { type ReactNode, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ErrorState } from '@/components/feedback/ErrorState';
import { FullPageLoader } from '@/components/loaders/FullPageLoader';
import { authService, SESSION_QUERY_KEY } from '@/services/auth/auth-service';
import { pendingSignOut } from '@/services/auth/pending-sign-out';
import { openSessionChannel } from '@/services/auth/session-channel';
import { store } from '@/store';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectSessionStatus, sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';

import { endSession } from './app-services';

/**
 * A sign-out the server never confirmed is retried before any session is restored. If it still
 * cannot be confirmed, the app starts signed out rather than resuming a session the user ended.
 */
async function loadSession(signal: AbortSignal): Promise<SessionUser | null> {
  if (pendingSignOut.isSet()) {
    if (!(await authService.logoutConfirmed())) return null;
    pendingSignOut.clear();
  }
  return authService.fetchSession(signal);
}

/**
 * Resolves whether a session exists before rendering routes, so guards never flash the
 * wrong page. Network/server failures show a retryable error rather than signing out.
 * Also keeps the browser's tabs in step: signing out in one ends the session in all of them.
 */
export function SessionBootstrap({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const status = useAppSelector(selectSessionStatus);
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: ({ signal }) => loadSession(signal),
    retry: false,
    staleTime: Infinity,
    meta: { suppressErrorNotification: true },
  });

  useEffect(() => {
    // Only settle the initial unknown state; later session changes (sign-in, expiry,
    // logout) are owned by their own flows and must not be overwritten by this probe.
    if (!session.isSuccess || status !== 'unknown') return;
    if (session.data) dispatch(sessionEstablished(session.data));
    else dispatch(sessionCleared());
  }, [dispatch, status, session.isSuccess, session.data]);

  useEffect(() => {
    const channel = openSessionChannel((message) => {
      const current = store.getState().auth.status;
      if (message.type === 'signed-out' && current === 'authenticated') {
        // Another tab signed out (or timed out): this tab shares its cookies, so it ends too.
        endSession('signed-out', { broadcast: false });
      } else if (message.type === 'signed-in' && current !== 'authenticated') {
        void authService
          .fetchSession()
          .then((user) => {
            if (user && store.getState().auth.status !== 'authenticated') {
              dispatch(sessionEstablished(user));
            }
          })
          .catch(() => undefined);
      }
    });
    return () => {
      channel.close();
    };
  }, [dispatch]);

  if (status !== 'unknown') return children;
  if (session.isError) {
    return (
      <ErrorState
        title="We couldn't load your session"
        message="Check your connection and try again."
        onRetry={() => void session.refetch()}
        retrying={session.isFetching}
      />
    );
  }
  return <FullPageLoader label="Loading application" />;
}
