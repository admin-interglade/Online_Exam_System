import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  type PerformanceParams,
  SCHOOL_PERFORMANCE_QUERY_KEYS,
  schoolPerformanceService,
} from '@/services/school-performance/school-performance-service';
import {
  type CreateExportRequest,
  type CreateShareRequest,
  type PerformanceExport,
} from '@/types/school-performance';

/**
 * School Performance Comparison queries. Each view has its own query, so each loads, fails and
 * retries on its own and shows its own error state (the global error toast is suppressed).
 */
const VIEW_META = { suppressErrorNotification: true } as const;
const STALE_TIME_MS = 60 * 1000;
/** While an export is waiting or running, the list is checked this often. */
export const EXPORT_POLL_MS = 3000;

export function usePerformanceOptions() {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.options(),
    queryFn: ({ signal }) => schoolPerformanceService.fetchOptions(signal),
    staleTime: STALE_TIME_MS,
    meta: VIEW_META,
  });
}

export function useRankings(params: PerformanceParams, enabled = true) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.rankings(params),
    queryFn: ({ signal }) => schoolPerformanceService.fetchRankings(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: VIEW_META,
  });
}

/** Needs an exam: disabled until one is chosen. */
export function useSectionHeatmap(params: PerformanceParams, enabled: boolean) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.sections(params),
    queryFn: ({ signal }) => schoolPerformanceService.fetchSectionPerformance(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: VIEW_META,
  });
}

/** Needs at least two schools: disabled until they are chosen. */
export function useComparison(params: PerformanceParams, enabled: boolean) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.comparison(params),
    queryFn: ({ signal }) => schoolPerformanceService.fetchComparison(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: VIEW_META,
  });
}

export function useSchoolPerformance(schoolId: string, params: PerformanceParams) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.school(schoolId, params),
    queryFn: ({ signal }) => schoolPerformanceService.fetchSchool(schoolId, params, signal),
    staleTime: STALE_TIME_MS,
    meta: VIEW_META,
  });
}

export function useShareRecipients(schoolId: string, enabled: boolean) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.recipients(schoolId),
    queryFn: ({ signal }) => schoolPerformanceService.fetchRecipients(schoolId, signal),
    enabled,
    meta: VIEW_META,
  });
}

export function useSchoolShares(schoolId: string) {
  const params = { schoolId, pageSize: 5 };
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.shares(params),
    queryFn: ({ signal }) => schoolPerformanceService.fetchShares(params, signal),
    meta: VIEW_META,
  });
}

const running = (items: readonly PerformanceExport[] | undefined) =>
  (items ?? []).some((item) => item.status === 'PENDING' || item.status === 'PROCESSING');

/** Recent exports; polls while one is still being generated. */
export function usePerformanceExports() {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.exports(),
    queryFn: ({ signal }) => schoolPerformanceService.fetchExports(signal),
    refetchInterval: (query) => (running(query.state.data) ? EXPORT_POLL_MS : false),
    meta: VIEW_META,
  });
}

export function useCreatePerformanceExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateExportRequest) => schoolPerformanceService.createExport(request),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.exports() }),
  });
}

export function useDownloadPerformanceExport() {
  return useMutation({
    mutationFn: (id: string) => schoolPerformanceService.downloadExport(id),
  });
}

export function useCreateShare() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateShareRequest) => schoolPerformanceService.createShare(request),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'shares'],
      }),
  });
}

export function useSharedReports(params: PerformanceParams) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.sharedReports(params),
    queryFn: ({ signal }) => schoolPerformanceService.fetchSharedReports(params, signal),
    placeholderData: keepPreviousData,
    meta: VIEW_META,
  });
}

export function useSharedReport(id: string) {
  return useQuery({
    queryKey: SCHOOL_PERFORMANCE_QUERY_KEYS.sharedReport(id),
    queryFn: ({ signal }) => schoolPerformanceService.fetchSharedReport(id, signal),
    meta: VIEW_META,
  });
}
