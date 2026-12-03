import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
  STUDENT_DASHBOARD_QUERY_KEY,
  studentDashboardService,
} from '@/services/student-dashboard/student-dashboard-service';

/** Statuses can change in another tab (payment), so data older than this is refetched. */
const STALE_TIME_MS = 30_000;

/**
 * The student's dashboard (R18). Refetches when the student returns to the tab (e.g. after
 * paying in the payment workflow) so payment and exam status reflect the backend, never a
 * redirect. The page renders its own error state, so the global toast is suppressed.
 */
export function useStudentDashboard() {
  return useQuery({
    queryKey: STUDENT_DASHBOARD_QUERY_KEY,
    queryFn: ({ signal }) => studentDashboardService.fetchDashboard(signal),
    staleTime: STALE_TIME_MS,
    refetchOnWindowFocus: true,
    meta: { suppressErrorNotification: true },
  });
}

/**
 * Marks the dashboard stale. Flows that change it (payment completion, exam submission) call
 * this when they finish, so the next visit shows the backend's new state.
 */
export function useRefreshStudentDashboard() {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY }),
    [queryClient],
  );
}
