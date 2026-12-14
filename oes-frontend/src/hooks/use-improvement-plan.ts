import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import { reportEngagementEvent } from '@/services/engagement/engagement-events';
import {
  IMPROVEMENT_PLAN_QUERY_KEY,
  improvementPlanKeys,
  improvementPlanService,
} from '@/services/improvement-plan/improvement-plan-service';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import { type ActivityInput } from '@/types/improvement-plan';

/** The page renders its own loading and error states, so the global error toast is suppressed. */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** The plan view; `planId` null is the active plan. */
export function useImprovementPlan(planId: string | null = null, enabled = true) {
  return useQuery({
    queryKey: improvementPlanKeys.plan(planId),
    queryFn: ({ signal }) => improvementPlanService.fetchPlan(planId, signal),
    enabled,
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function usePlanHistory(enabled = true) {
  return useQuery({
    queryKey: improvementPlanKeys.plans(),
    queryFn: ({ signal }) => improvementPlanService.fetchPlans(signal),
    enabled,
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function usePlanProgress(planId: string | null, enabled = true) {
  return useQuery({
    queryKey: improvementPlanKeys.progress(planId),
    queryFn: ({ signal }) => improvementPlanService.fetchProgress(planId, signal),
    enabled,
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function usePlanProgressHistory(planId: string | null, enabled = true) {
  return useQuery({
    queryKey: improvementPlanKeys.history(planId),
    queryFn: ({ signal }) => improvementPlanService.fetchProgressHistory(planId, signal),
    enabled,
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Re-reads the plan, its progress and the history after anything that changes them. */
function useInvalidatePlan() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: IMPROVEMENT_PLAN_QUERY_KEY });
}

export function useRefreshPlan() {
  const invalidate = useInvalidatePlan();
  return useMutation({
    mutationFn: () => improvementPlanService.refresh(),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: (result) => (result.refreshed ? invalidate() : undefined),
  });
}

/** Opening or completing a material. Never retried: the server counts engagement time. */
export function useRecordMaterialActivity() {
  const invalidate = useInvalidatePlan();
  return useMutation({
    mutationFn: (input: ActivityInput) => improvementPlanService.recordActivity(input),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: () => invalidate(),
  });
}

/** Starts or resumes a plan practice test. Never retried: it uses one of the day's tries. */
export function useStartPlanPractice() {
  const invalidate = useInvalidatePlan();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (practiceTestId: string) => improvementPlanService.startPractice(practiceTestId),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: (_started, practiceTestId) => {
      reportEngagementEvent({ eventType: 'PRACTICE_STARTED', practiceTestId });
    },
    onSettled: () =>
      Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY }),
      ]),
  });
}
