import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  FINANCIAL_REPORT_QUERY_KEYS,
  financialReportsService,
  type ReportParams,
} from '@/services/financial-reports/financial-reports-service';
import {
  type CreateFinancialExportRequest,
  type FinancialReportExport,
} from '@/types/financial-reports';

/**
 * Financial reports queries. Sections render their own error states, so the global error toast
 * is suppressed for reads; mutations report errors through the caller.
 */
const SECTION_META = { suppressErrorNotification: true } as const;
const STALE_TIME_MS = 60 * 1000;
/** While an export is queued or running, the job list is checked this often. */
export const EXPORT_POLL_MS = 3000;

export function useFinancialReportOptions() {
  return useQuery({
    queryKey: FINANCIAL_REPORT_QUERY_KEYS.options(),
    queryFn: ({ signal }) => financialReportsService.fetchOptions(signal),
    staleTime: STALE_TIME_MS,
    meta: SECTION_META,
  });
}

export function useTransactionPreview(params: ReportParams, enabled: boolean) {
  return useQuery({
    queryKey: FINANCIAL_REPORT_QUERY_KEYS.transactions(params),
    queryFn: ({ signal }) => financialReportsService.fetchTransactions(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: SECTION_META,
  });
}

export function useSchoolSummaryPreview(params: ReportParams, enabled: boolean) {
  return useQuery({
    queryKey: FINANCIAL_REPORT_QUERY_KEYS.schoolSummary(params),
    queryFn: ({ signal }) => financialReportsService.fetchSchoolSummary(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: SECTION_META,
  });
}

export const isRunning = (item: FinancialReportExport) =>
  item.status === 'QUEUED' || item.status === 'PROCESSING';

/** The organization's recent exports; polls while one is queued or running. */
export function useFinancialExports() {
  return useQuery({
    queryKey: FINANCIAL_REPORT_QUERY_KEYS.exports(),
    queryFn: ({ signal }) => financialReportsService.fetchExports(signal),
    refetchInterval: (query) =>
      (query.state.data ?? []).some(isRunning) ? EXPORT_POLL_MS : false,
    meta: SECTION_META,
  });
}

export function useCreateFinancialExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateFinancialExportRequest) =>
      financialReportsService.createExport(request),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: FINANCIAL_REPORT_QUERY_KEYS.exports() }),
  });
}

export function useRetryFinancialExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => financialReportsService.retryExport(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: FINANCIAL_REPORT_QUERY_KEYS.exports() }),
  });
}

export function useDownloadFinancialExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => financialReportsService.downloadExport(id),
    // A 409/410 means the list is out of date (expired or not ready): refresh it.
    onError: () =>
      queryClient.invalidateQueries({ queryKey: FINANCIAL_REPORT_QUERY_KEYS.exports() }),
  });
}
