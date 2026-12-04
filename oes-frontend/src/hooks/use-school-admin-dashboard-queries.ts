import { useCallback } from 'react';
import { keepPreviousData, useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  SCHOOL_DASHBOARD_QUERY_KEYS,
  schoolAdminDashboardService,
  type WidgetParams,
} from '@/services/school-admin-dashboard/school-admin-dashboard-service';

/**
 * School Admin dashboard queries. Each widget has its own query, so each loads, fails and
 * retries on its own; widgets render their own error UI, so the global error toast is
 * suppressed. The query key includes the widget's parameters: an unchanged filter never
 * refetches, and React Query aborts a superseded request through `signal`.
 */
const WIDGET_META = { suppressErrorNotification: true } as const;
const STALE_TIME_MS = 60 * 1000;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export const SCHOOL_DASHBOARD_EXAM_LIMIT = 5;
export const SCHOOL_DASHBOARD_TOP_LIMIT = 10;

export function useSchoolDashboardOverview() {
  return useQuery({
    queryKey: SCHOOL_DASHBOARD_QUERY_KEYS.overview(),
    queryFn: ({ signal }) => schoolAdminDashboardService.fetchOverview(signal),
    staleTime: STALE_TIME_MS,
    meta: WIDGET_META,
  });
}

type Fetcher<T> = (params: WidgetParams, signal?: AbortSignal) => Promise<T>;

function useWidget<T>(widget: string, fetcher: Fetcher<T>, params: WidgetParams, enabled: boolean) {
  return useQuery({
    queryKey: SCHOOL_DASHBOARD_QUERY_KEYS.widget(widget, params),
    queryFn: ({ signal }) => fetcher(params, signal),
    staleTime: STALE_TIME_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    // Keep the previous filter's numbers on screen (marked as updating) while new ones load.
    placeholderData: keepPreviousData,
    enabled,
    meta: WIDGET_META,
  });
}

export const useSchoolStudents = (params: WidgetParams, enabled: boolean) =>
  useWidget(
    'students',
    (p, signal) => schoolAdminDashboardService.fetchStudents(p, signal),
    params,
    enabled,
  );

export const useSchoolPayments = (params: WidgetParams, enabled: boolean) =>
  useWidget(
    'payments',
    (p, signal) => schoolAdminDashboardService.fetchPayments(p, signal),
    params,
    enabled,
  );

export const useSchoolExams = (params: WidgetParams, enabled: boolean) =>
  useWidget(
    'exams',
    (p, signal) => schoolAdminDashboardService.fetchExams(p, signal),
    params,
    enabled,
  );

export const useSchoolPerformance = (params: WidgetParams, enabled: boolean) =>
  useWidget(
    'performance',
    (p, signal) => schoolAdminDashboardService.fetchPerformance(p, signal),
    params,
    enabled,
  );

export const useSchoolTopPerformers = (params: WidgetParams, enabled: boolean) =>
  useWidget(
    'top-performers',
    (p, signal) => schoolAdminDashboardService.fetchTopPerformers(p, signal),
    params,
    enabled,
  );

export const useSchoolRanking = (params: WidgetParams, enabled: boolean) =>
  useWidget(
    'ranking',
    (p, signal) => schoolAdminDashboardService.fetchRanking(p, signal),
    params,
    enabled,
  );

/** Manual refresh: refetches the overview and every widget currently on screen. */
export function useRefreshSchoolDashboard() {
  const client = useQueryClient();
  const fetching = useIsFetching({ queryKey: SCHOOL_DASHBOARD_QUERY_KEYS.all }) > 0;
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: SCHOOL_DASHBOARD_QUERY_KEYS.all }),
    [client],
  );
  return { refresh, refreshing: fetching };
}
