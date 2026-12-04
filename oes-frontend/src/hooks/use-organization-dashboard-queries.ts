import { useCallback } from 'react';
import { keepPreviousData, useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  ORG_DASHBOARD_QUERY_KEYS,
  organizationDashboardService,
  type OrgWidgetParams,
} from '@/services/organization-dashboard/organization-dashboard-service';

/**
 * Organization Admin dashboard queries. Each widget has its own query, so each loads, fails and
 * retries on its own; widgets render their own error UI, so the global error toast is
 * suppressed. The query key includes the widget's parameters: an unchanged filter never
 * refetches (no duplicate requests), and React Query aborts a superseded request through
 * `signal` when the filters change (stale responses are never shown).
 */
const WIDGET_META = { suppressErrorNotification: true } as const;
const STALE_TIME_MS = 60 * 1000;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export const ORG_TOP_SCHOOLS_LIMIT = 10;

export function useOrgDashboardOverview() {
  return useQuery({
    queryKey: ORG_DASHBOARD_QUERY_KEYS.overview(),
    queryFn: ({ signal }) => organizationDashboardService.fetchOverview(signal),
    staleTime: STALE_TIME_MS,
    meta: WIDGET_META,
  });
}

type Fetcher<T> = (params: OrgWidgetParams, signal?: AbortSignal) => Promise<T>;

function useWidget<T>(
  widget: string,
  fetcher: Fetcher<T>,
  params: OrgWidgetParams,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ORG_DASHBOARD_QUERY_KEYS.widget(widget, params),
    queryFn: ({ signal }) => fetcher(params, signal),
    staleTime: STALE_TIME_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    // Keep the previous filter's numbers on screen (marked as updating) while new ones load.
    placeholderData: keepPreviousData,
    enabled,
    meta: WIDGET_META,
  });
}

const service = organizationDashboardService;

export const useOrgSummary = (params: OrgWidgetParams, enabled: boolean) =>
  useWidget('summary', (p, signal) => service.fetchSummary(p, signal), params, enabled);

export const useOrgRegistrations = (params: OrgWidgetParams, enabled: boolean) =>
  useWidget('registrations', (p, signal) => service.fetchRegistrations(p, signal), params, enabled);

export const useOrgExamPerformance = (params: OrgWidgetParams, enabled: boolean) =>
  useWidget(
    'exam-performance',
    (p, signal) => service.fetchExamPerformance(p, signal),
    params,
    enabled,
  );

export const useOrgTopSchools = (params: OrgWidgetParams, enabled: boolean) =>
  useWidget('top-schools', (p, signal) => service.fetchTopSchools(p, signal), params, enabled);

export const useOrgProctoring = (params: OrgWidgetParams, enabled: boolean) =>
  useWidget('proctoring', (p, signal) => service.fetchProctoring(p, signal), params, enabled);

export function useOrgSchoolDashboard(schoolId: string, params: OrgWidgetParams) {
  return useQuery({
    queryKey: ORG_DASHBOARD_QUERY_KEYS.widget(`school:${schoolId}`, params),
    queryFn: ({ signal }) => service.fetchSchool(schoolId, params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    meta: WIDGET_META,
  });
}

/** Manual refresh: refetches the overview and every widget currently on screen. */
export function useRefreshOrgDashboard() {
  const client = useQueryClient();
  const fetching = useIsFetching({ queryKey: ORG_DASHBOARD_QUERY_KEYS.all }) > 0;
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: ORG_DASHBOARD_QUERY_KEYS.all }),
    [client],
  );
  return { refresh, refreshing: fetching };
}
