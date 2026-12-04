import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  BULK_UPLOAD_QUERY_KEYS,
  bulkUploadsService,
  type RowsQuery,
} from '@/services/school-bulk-uploads/bulk-uploads-service';
import {
  RUNNING_STATUSES,
  type UploadDetail,
  type UploadHistoryQuery,
} from '@/types/school-bulk-uploads';

/**
 * Bulk student upload queries (School Admin, oes-backend ADR 0013). An upload that is queued or
 * processing is polled until it reaches a final status; its rows refresh with it.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
/** While registration runs in the background, progress is checked this often (tests shorten it). */
export const uploadPolling = { intervalMs: 3000 };

export const isRunning = (upload: UploadDetail | undefined) =>
  upload !== undefined && RUNNING_STATUSES.includes(upload.status);

export function useBulkUploadOptions() {
  return useQuery({
    queryKey: BULK_UPLOAD_QUERY_KEYS.options(),
    queryFn: ({ signal }) => bulkUploadsService.fetchOptions(signal),
    staleTime: 10 * 60 * 1000,
    meta: OWN_ERROR_UI,
  });
}

export function useUploadHistory(query: UploadHistoryQuery) {
  return useQuery({
    queryKey: BULK_UPLOAD_QUERY_KEYS.history(query),
    queryFn: ({ signal }) => bulkUploadsService.fetchHistory(query, signal),
    placeholderData: keepPreviousData,
    refetchInterval: (state) =>
      (state.state.data?.items ?? []).some((item) => RUNNING_STATUSES.includes(item.status))
        ? uploadPolling.intervalMs
        : false,
    meta: OWN_ERROR_UI,
  });
}

export function useUpload(id: string | null) {
  return useQuery({
    queryKey: BULK_UPLOAD_QUERY_KEYS.upload(id ?? ''),
    queryFn: ({ signal }) => bulkUploadsService.fetchUpload(id ?? '', signal),
    enabled: id !== null && id !== '',
    refetchInterval: (state) => (isRunning(state.state.data) ? uploadPolling.intervalMs : false),
    meta: OWN_ERROR_UI,
  });
}

export function useUploadRows(id: string | null, query: RowsQuery, running: boolean) {
  return useQuery({
    queryKey: BULK_UPLOAD_QUERY_KEYS.rows(id ?? '', query),
    queryFn: ({ signal }) => bulkUploadsService.fetchRows(id ?? '', query, signal),
    enabled: id !== null && id !== '',
    placeholderData: keepPreviousData,
    refetchInterval: running ? uploadPolling.intervalMs : false,
    meta: OWN_ERROR_UI,
  });
}

function useUploadChanged() {
  const queryClient = useQueryClient();
  return (upload: UploadDetail) => {
    queryClient.setQueryData(BULK_UPLOAD_QUERY_KEYS.upload(upload.id), upload);
    void queryClient.invalidateQueries({ queryKey: [...BULK_UPLOAD_QUERY_KEYS.all, 'history'] });
    void queryClient.invalidateQueries({
      queryKey: [...BULK_UPLOAD_QUERY_KEYS.upload(upload.id), 'rows'],
    });
    if (upload.parent) {
      void queryClient.invalidateQueries({
        queryKey: BULK_UPLOAD_QUERY_KEYS.upload(upload.parent.id),
      });
    }
  };
}

export function useUploadFile() {
  const changed = useUploadChanged();
  return useMutation({
    mutationFn: ({ file, parentUploadId }: { file: File; parentUploadId?: string | null }) =>
      bulkUploadsService.upload(file, parentUploadId),
    onSuccess: changed,
    meta: OWN_ERROR_UI,
  });
}

export function useConfirmUpload() {
  const changed = useUploadChanged();
  return useMutation({
    mutationFn: (id: string) => bulkUploadsService.confirm(id),
    onSuccess: (outcome) => {
      changed(outcome.upload);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useCancelUpload() {
  const changed = useUploadChanged();
  return useMutation({
    mutationFn: (id: string) => bulkUploadsService.cancel(id),
    onSuccess: changed,
    meta: OWN_ERROR_UI,
  });
}
