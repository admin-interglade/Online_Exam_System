import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  integrityQueryKey,
  PROCTORING_REVIEW_QUERY_KEY,
  proctoringReviewService,
  reviewQueueQueryKey,
} from '@/services/proctoring-review/proctoring-review-service';
import { type ReviewQueueFilter } from '@/types/proctoring-review';

/** The pages render their own loading and error states: no global error toast. */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** A paused student is waiting: the queue refreshes by itself. */
export const REVIEW_QUEUE_POLL_MS = 30_000;

export function useReviewQueue(filter: ReviewQueueFilter, page: number) {
  return useQuery({
    queryKey: reviewQueueQueryKey(filter, page),
    queryFn: ({ signal }) => proctoringReviewService.fetchQueue(filter, page, signal),
    refetchInterval: REVIEW_QUEUE_POLL_MS,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAttemptIntegrity(attemptId: string) {
  return useQuery({
    queryKey: integrityQueryKey(attemptId),
    queryFn: ({ signal }) => proctoringReviewService.fetchIntegrity(attemptId, signal),
    enabled: attemptId !== '',
    refetchOnWindowFocus: false,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useResumePausedAttempt(attemptId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => proctoringReviewService.resumePaused(attemptId, reason),
    meta: OWN_ERROR_UI,
    onSettled: () => client.invalidateQueries({ queryKey: PROCTORING_REVIEW_QUERY_KEY }),
  });
}
