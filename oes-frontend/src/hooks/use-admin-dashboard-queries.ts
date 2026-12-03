import { keepPreviousData, useQuery } from '@tanstack/react-query';

import {
  ADMIN_DASHBOARD_QUERY_KEYS,
  adminDashboardService,
  type DashboardRange,
} from '@/services/admin-dashboard/admin-dashboard-service';

/**
 * Portal Admin dashboard queries. Each widget has its own query, so each loads, fails and retries
 * on its own. Widgets render their own error UI, so the global error toast is suppressed.
 * Query keys include the range, so an unchanged filter never refetches and rapid changes are
 * cancelled (React Query aborts the superseded request through `signal`).
 */
const WIDGET_META = { suppressErrorNotification: true } as const;
/** Operational numbers: fresh enough for a monitoring page without hammering the API. */
const STALE_TIME_MS = 60 * 1000;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export const DASHBOARD_SCHOOL_LIMIT = 8;
export const DASHBOARD_EXAM_LIMIT = 5;

export function useDashboardOverview() {
  return useQuery({
    queryKey: ADMIN_DASHBOARD_QUERY_KEYS.overview(),
    queryFn: ({ signal }) => adminDashboardService.fetchOverview(signal),
    staleTime: STALE_TIME_MS,
    meta: WIDGET_META,
  });
}

export function useDashboardStudents(enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_DASHBOARD_QUERY_KEYS.students(DASHBOARD_SCHOOL_LIMIT),
    queryFn: ({ signal }) => adminDashboardService.fetchStudents(DASHBOARD_SCHOOL_LIMIT, signal),
    staleTime: STALE_TIME_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    enabled,
    meta: WIDGET_META,
  });
}

/** Keeps the previous range's numbers on screen (marked as updating) while a new range loads. */
export function useDashboardRegistrations(range: DashboardRange, enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_DASHBOARD_QUERY_KEYS.registrations(range),
    queryFn: ({ signal }) => adminDashboardService.fetchRegistrations(range, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: WIDGET_META,
  });
}

export function useDashboardPayments(range: DashboardRange, enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_DASHBOARD_QUERY_KEYS.payments(range),
    queryFn: ({ signal }) => adminDashboardService.fetchPayments(range, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    enabled,
    meta: WIDGET_META,
  });
}

export function useDashboardExams(enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_DASHBOARD_QUERY_KEYS.exams(DASHBOARD_EXAM_LIMIT),
    queryFn: ({ signal }) => adminDashboardService.fetchExams(DASHBOARD_EXAM_LIMIT, signal),
    staleTime: STALE_TIME_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    enabled,
    meta: WIDGET_META,
  });
}

export function useDashboardProctoring(enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_DASHBOARD_QUERY_KEYS.proctoring(),
    queryFn: ({ signal }) => adminDashboardService.fetchProctoring(signal),
    staleTime: STALE_TIME_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    enabled,
    meta: WIDGET_META,
  });
}
