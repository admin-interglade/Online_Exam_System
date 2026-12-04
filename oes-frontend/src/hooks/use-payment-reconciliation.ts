import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  mismatchesQueryKey,
  RECONCILIATION_QUERY_KEY,
  reconciliationRunsQueryKey,
  reconciliationService,
} from '@/services/payment-reconciliation/reconciliation-service';
import { type Paged, type ReconciliationRun } from '@/types/payment-reconciliation';

/** How often the runs list is re-read while a run is still in progress. */
export const RECONCILIATION_POLL_MS = 10_000;

const isRunning = (run: ReconciliationRun) => run.status.known === 'IN_PROGRESS';

/** Reconciliation runs in the backend's order (latest first). Polled while one is running. */
export function useReconciliationRuns(page: number, pageSize: number) {
  return useQuery({
    queryKey: reconciliationRunsQueryKey(page, pageSize),
    queryFn: ({ signal }) => reconciliationService.fetchRuns({ page, pageSize }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.items.some(isRunning) ? RECONCILIATION_POLL_MS : false,
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

/**
 * A run's summary from any runs page already loaded (there is no single-run API). Falls back to
 * the first page so a direct link still shows the summary when the run is recent.
 */
export function useReconciliationRun(runId: string) {
  const queryClient = useQueryClient();
  const firstPage = useReconciliationRuns(1, 20);
  const cached = queryClient
    .getQueriesData<Paged<ReconciliationRun>>({ queryKey: [...RECONCILIATION_QUERY_KEY, 'runs'] })
    .flatMap(([, data]) => data?.items ?? [])
    .find((run) => run.id === runId);
  return {
    run: cached ?? firstPage.data?.items.find((run) => run.id === runId) ?? null,
    loading: !cached && firstPage.isPending,
  };
}

export function useRunMismatches(runId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: mismatchesQueryKey(runId, page, pageSize),
    queryFn: ({ signal }) =>
      reconciliationService.fetchMismatches(runId, { page, pageSize }, signal),
    placeholderData: keepPreviousData,
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

/** Starts a manual run, then re-reads runs and mismatches. Never retried automatically. */
export function useStartReconciliation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (idempotencyKey: string) => reconciliationService.startRun(idempotencyKey),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: RECONCILIATION_QUERY_KEY }),
  });
}
