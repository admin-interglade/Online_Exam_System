import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { BROADCAST_QUERY_KEYS, broadcastService } from '@/services/broadcasts/broadcast-service';
import {
  type Broadcast,
  type BroadcastInput,
  type BroadcastListQuery,
  type BroadcastUpdate,
  type FailedDeliveryQuery,
  type PreviewRequest,
  type ReminderSettingsInput,
} from '@/types/broadcasts';

/**
 * Broadcast queries (oes-backend docs/broadcasts-api.md). The screens render their own loading,
 * empty and error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

/** While a broadcast is being processed its numbers change; they are read again this often. */
export const PROCESSING_REFRESH_MS = 10_000;

const whileProcessing = (status: string | undefined) =>
  status === 'PROCESSING' ? PROCESSING_REFRESH_MS : false;

export function useBroadcastTargetOptions() {
  return useQuery({
    queryKey: BROADCAST_QUERY_KEYS.options(),
    queryFn: ({ signal }) => broadcastService.fetchTargetOptions(signal),
    staleTime: 60_000,
    meta: OWN_ERROR_UI,
  });
}

export function useBroadcasts(query: BroadcastListQuery) {
  return useQuery({
    queryKey: BROADCAST_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => broadcastService.fetchBroadcasts(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useBroadcast(id: string) {
  return useQuery({
    queryKey: BROADCAST_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => broadcastService.fetchBroadcast(id, signal),
    enabled: id !== '',
    refetchInterval: (query) => whileProcessing(query.state.data?.status),
    meta: OWN_ERROR_UI,
  });
}

export function useBroadcastStatistics(id: string, enabled = true) {
  return useQuery({
    queryKey: BROADCAST_QUERY_KEYS.statistics(id),
    queryFn: ({ signal }) => broadcastService.fetchStatistics(id, signal),
    enabled: id !== '' && enabled,
    refetchInterval: (query) => whileProcessing(query.state.data?.status),
    meta: OWN_ERROR_UI,
  });
}

export function useBroadcastFailedDeliveries(
  id: string,
  query: FailedDeliveryQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: BROADCAST_QUERY_KEYS.failedDeliveries(id, query),
    queryFn: ({ signal }) => broadcastService.fetchFailedDeliveries(id, query, signal),
    enabled: id !== '' && enabled,
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

/** Counts for the chosen audience. Not cached: the audience changes as students do. */
export function usePreviewAudience() {
  return useMutation({
    mutationFn: (request: PreviewRequest) => broadcastService.previewAudience(request),
    meta: OWN_ERROR_UI,
  });
}

function useStoreBroadcast() {
  const queryClient = useQueryClient();
  return (broadcast: Broadcast) => {
    queryClient.setQueryData(BROADCAST_QUERY_KEYS.detail(broadcast.broadcastId), broadcast);
    void queryClient.invalidateQueries({ queryKey: BROADCAST_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({
      queryKey: BROADCAST_QUERY_KEYS.statistics(broadcast.broadcastId),
    });
  };
}

export function useCreateBroadcast() {
  const store = useStoreBroadcast();
  return useMutation({
    mutationFn: (input: BroadcastInput) => broadcastService.createBroadcast(input),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateBroadcast(id: string) {
  const store = useStoreBroadcast();
  return useMutation({
    mutationFn: (input: BroadcastUpdate) => broadcastService.updateBroadcast(id, input),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useCancelBroadcast() {
  const store = useStoreBroadcast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => broadcastService.cancelBroadcast(id),
    onSuccess: store,
    // A refused cancellation means the broadcast moved on: show what it is now.
    onError: (_error, id) => {
      void queryClient.invalidateQueries({ queryKey: BROADCAST_QUERY_KEYS.detail(id) });
      void queryClient.invalidateQueries({ queryKey: BROADCAST_QUERY_KEYS.lists() });
    },
    meta: OWN_ERROR_UI,
  });
}

export function useReminderSettings() {
  return useQuery({
    queryKey: BROADCAST_QUERY_KEYS.reminderSettings(),
    queryFn: ({ signal }) => broadcastService.fetchReminderSettings(signal),
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateReminderSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReminderSettingsInput) => broadcastService.updateReminderSettings(input),
    onSuccess: (settings) => {
      queryClient.setQueryData(BROADCAST_QUERY_KEYS.reminderSettings(), settings);
    },
    meta: OWN_ERROR_UI,
  });
}
