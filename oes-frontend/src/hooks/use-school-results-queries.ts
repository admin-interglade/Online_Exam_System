import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  type ResultsParams,
  SCHOOL_RESULTS_QUERY_KEYS,
  schoolResultsService,
} from '@/services/school-results/school-results-service';
import { type CreateExportRequest, type ReportExport } from '@/types/school-results';

/**
 * School Results and Reports queries. Each section has its own query, so each loads, fails and
 * retries on its own and shows its own error state (the global error toast is suppressed).
 */
const SECTION_META = { suppressErrorNotification: true } as const;
const STALE_TIME_MS = 60 * 1000;
/** While an export is waiting or running, its status is checked this often. */
export const EXPORT_POLL_MS = 3000;

export function useSchoolResultsOptions() {
  return useQuery({
    queryKey: SCHOOL_RESULTS_QUERY_KEYS.options(),
    queryFn: ({ signal }) => schoolResultsService.fetchOptions(signal),
    staleTime: STALE_TIME_MS,
    meta: SECTION_META,
  });
}

export function useSchoolResults(params: ResultsParams, enabled = true) {
  return useQuery({
    queryKey: SCHOOL_RESULTS_QUERY_KEYS.results(params),
    queryFn: ({ signal }) => schoolResultsService.fetchResults(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: SECTION_META,
  });
}

export function useQualifiedStudents(params: ResultsParams, enabled = true) {
  return useQuery({
    queryKey: SCHOOL_RESULTS_QUERY_KEYS.qualified(params),
    queryFn: ({ signal }) => schoolResultsService.fetchQualified(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: SECTION_META,
  });
}

/** Needs an exam: disabled until one is chosen. */
export function useSectionPerformance(params: ResultsParams, enabled: boolean) {
  return useQuery({
    queryKey: SCHOOL_RESULTS_QUERY_KEYS.sections(params),
    queryFn: ({ signal }) => schoolResultsService.fetchSectionPerformance(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: SECTION_META,
  });
}

const running = (items: readonly ReportExport[] | undefined) =>
  (items ?? []).some((item) => item.status === 'PENDING' || item.status === 'PROCESSING');

/** Recent exports; polls while one is still being generated. */
export function useReportExports() {
  return useQuery({
    queryKey: SCHOOL_RESULTS_QUERY_KEYS.exports(),
    queryFn: ({ signal }) => schoolResultsService.fetchExports(signal),
    refetchInterval: (query) => (running(query.state.data) ? EXPORT_POLL_MS : false),
    meta: SECTION_META,
  });
}

export function useCreateExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateExportRequest) => schoolResultsService.createExport(request),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: SCHOOL_RESULTS_QUERY_KEYS.exports() }),
  });
}

export function useDownloadExport() {
  return useMutation({
    mutationFn: (id: string) => schoolResultsService.downloadExport(id),
  });
}
