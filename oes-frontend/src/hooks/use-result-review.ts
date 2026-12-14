import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  attemptReviewQueryKey,
  publicationStatusQueryKey,
  readinessQueryKey,
  RESULT_REVIEW_QUERY_KEY,
  resultReviewService,
  reviewListQueryKey,
  reviewOptionsQueryKey,
  reviewSummaryQueryKey,
} from '@/services/result-review/result-review-service';
import {
  type PublicationRequest,
  type PublicationScope,
  type ReviewDecisionInput,
  type ReviewListQuery,
} from '@/types/result-review';

/**
 * Result review and publication queries and mutations. Pages render their own loading, empty,
 * blocked and error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** Polls while a publication runs or notifications are still going out. */
const STATUS_POLL_MS = 10_000;

export function useReviewSummary(examId: string) {
  return useQuery({
    queryKey: reviewSummaryQueryKey(examId),
    queryFn: ({ signal }) => resultReviewService.summary(examId, signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useReviewList(examId: string, query: ReviewListQuery) {
  return useQuery({
    queryKey: reviewListQueryKey(examId, query),
    queryFn: ({ signal }) => resultReviewService.list(examId, query, signal),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useReviewOptions(examId: string) {
  return useQuery({
    queryKey: reviewOptionsQueryKey(examId),
    queryFn: ({ signal }) => resultReviewService.options(examId, signal),
    staleTime: 60_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAttemptReview(attemptId: string) {
  return useQuery({
    queryKey: attemptReviewQueryKey(attemptId),
    queryFn: ({ signal }) => resultReviewService.attempt(attemptId, signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Records a decision; every review view of the exam is refetched from the server. */
export function useReviewDecision(attemptId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReviewDecisionInput) => resultReviewService.decide(attemptId, input),
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: RESULT_REVIEW_QUERY_KEY }),
  });
}

export function usePublicationReadiness(
  examId: string,
  scope: PublicationScope,
  categoryIds: readonly string[],
) {
  return useQuery({
    queryKey: readinessQueryKey(examId, scope, categoryIds),
    queryFn: ({ signal }) => resultReviewService.readiness(examId, scope, categoryIds, signal),
    // A category scope without categories has nothing to check yet.
    enabled: scope === 'ALL' || categoryIds.length > 0,
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function usePublicationStatus(examId: string) {
  return useQuery({
    queryKey: publicationStatusQueryKey(examId),
    queryFn: ({ signal }) => resultReviewService.publicationStatus(examId, signal),
    refetchInterval: (query) => {
      const current = query.state.data?.current;
      if (!current) return false;
      return current.status === 'PROCESSING' || current.notifications.pending > 0
        ? STATUS_POLL_MS
        : false;
    },
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function usePublicationAction<TInput, TResult>(
  examId: string,
  action: (input: TInput) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [...RESULT_REVIEW_QUERY_KEY, examId] }),
  });
}

/** Publishes now, or schedules when `publishAt` is set. */
export function usePublishResults(examId: string) {
  return usePublicationAction(examId, (request: PublicationRequest) =>
    resultReviewService.publish(examId, request),
  );
}

export function useCancelPublicationSchedule(examId: string) {
  return usePublicationAction(examId, () => resultReviewService.cancelSchedule(examId));
}
