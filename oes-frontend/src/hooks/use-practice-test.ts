import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import { reportEngagementEvent } from '@/services/engagement/engagement-events';
import {
  PRACTICE_QUERY_KEY,
  practiceAttemptQueryKey,
  practiceInfoQueryKey,
  practiceResultQueryKey,
  practiceReviewQueryKey,
  practiceTestService,
} from '@/services/practice-test/practice-test-service';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import { STUDENT_RESULTS_QUERY_KEY } from '@/services/student-results/student-results-service';
import { type AnswerInput } from '@/types/practice-test';

const retryReads = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** `GET /practice`: configuration and (for a student) today's allowance. */
export function usePracticeInfo(categoryId: string | null) {
  return useQuery({
    queryKey: practiceInfoQueryKey(categoryId),
    queryFn: ({ signal }) => practiceTestService.fetchInfo(categoryId, signal),
    retry: retryReads,
    // The allowance changes with every attempt, so it is always re-read on return to the page.
    staleTime: 0,
    // A visitor switching category keeps seeing the page (and the picker) while it reloads.
    placeholderData: keepPreviousData,
    meta: { suppressErrorNotification: true },
  });
}

/** Creates (or resumes) an attempt. Never retried: it reserves one of the day's tries. */
export function useCreatePracticeAttempt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (categoryId: string | null) => practiceTestService.createAttempt(categoryId),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: () => {
      reportEngagementEvent({ eventType: 'PRACTICE_STARTED' });
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [...PRACTICE_QUERY_KEY, 'info'] }),
        queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY }),
      ]),
  });
}

/** `GET /attempts/:id`: instructions, resuming, and the runner's source of truth. */
export function usePracticeAttempt(id: string) {
  return useQuery({
    queryKey: practiceAttemptQueryKey(id),
    queryFn: ({ signal }) => practiceTestService.fetchAttempt(id, signal),
    retry: retryReads,
    // The server clock owns the timer: never reuse a stale copy.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    meta: { suppressErrorNotification: true },
  });
}

export function useBeginPracticeAttempt(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => practiceTestService.begin(id),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: practiceAttemptQueryKey(id) }),
  });
}

export function useSubmitPracticeAnswer(id: string) {
  return useMutation({
    mutationFn: (input: AnswerInput) => practiceTestService.answer(id, input),
    retry: false,
    meta: { suppressErrorNotification: true },
  });
}

export function useSubmitPracticeAttempt(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => practiceTestService.submit(id),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: practiceAttemptQueryKey(id) }),
        queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY }),
        // A new result changes the history, its summary and the analytics.
        queryClient.invalidateQueries({ queryKey: STUDENT_RESULTS_QUERY_KEY }),
      ]),
  });
}

export function usePracticeResult(id: string) {
  return useQuery({
    queryKey: practiceResultQueryKey(id),
    queryFn: ({ signal }) => practiceTestService.fetchResult(id, signal),
    retry: retryReads,
    meta: { suppressErrorNotification: true },
  });
}

/** Answers, correct answers and explanations. Only requested once the result is on screen. */
export function usePracticeReview(id: string, enabled: boolean) {
  return useQuery({
    queryKey: practiceReviewQueryKey(id),
    queryFn: ({ signal }) => practiceTestService.fetchReview(id, signal),
    enabled,
    retry: retryReads,
    meta: { suppressErrorNotification: true },
  });
}
