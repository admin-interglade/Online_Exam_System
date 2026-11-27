import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { type ApiError, normalizeApiError } from './api-error';

const STALE_TIME_MS = 30_000;
const MAX_RETRIES = 2;

/**
 * Per-query/mutation options read by the global error handler. Set
 * `meta: { suppressErrorNotification: true }` when a component renders its own error UI.
 */
declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError;
    queryMeta: { suppressErrorNotification?: boolean };
    mutationMeta: { suppressErrorNotification?: boolean };
  }
}

export interface QueryClientHandlers {
  /** Receives every failed query/mutation that did not opt out of notifications. */
  onError: (error: ApiError) => void;
}

/**
 * Builds the app QueryClient. React Query already dedupes concurrent identical queries and
 * passes an AbortSignal to query functions; services forward it to axios for cancellation.
 */
export function createQueryClient({ onError }: QueryClientHandlers): QueryClient {
  const report = (error: unknown, suppress: boolean | undefined) => {
    const apiError = normalizeApiError(error);
    // 401s are handled by the session layer and cancellations are not failures.
    if (suppress || apiError.kind === 'cancelled' || apiError.kind === 'unauthorized') return;
    onError(apiError);
  };

  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        report(error, query.meta?.suppressErrorNotification);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        report(error, mutation.meta?.suppressErrorNotification);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        refetchOnWindowFocus: false,
        // Retrying a 4xx repeats the same rejection, so only retry transient failures.
        retry: (failureCount, error) =>
          failureCount < MAX_RETRIES && !normalizeApiError(error).isClientError,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
