import { type ReactNode, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ErrorState } from '@/components/feedback/ErrorState';
import { FullPageLoader } from '@/components/loaders/FullPageLoader';
import { authService, SESSION_QUERY_KEY } from '@/services/auth/auth-service';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectSessionStatus, sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

/**
 * Resolves whether a session exists before rendering routes, so guards never flash the
 * wrong page. Network/server failures show a retryable error rather than signing out.
 */
export function SessionBootstrap({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const status = useAppSelector(selectSessionStatus);
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: ({ signal }) => authService.fetchSession(signal),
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
