import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  evaluationQueryKey,
  examEvaluationService,
  studentResultQueryKey,
} from '@/services/exam-evaluation/exam-evaluation-service';
import {
  type EvaluationOverview,
  type ReEvaluationInput,
  type StudentResult,
} from '@/types/exam-evaluation';

/**
 * Evaluation queries and mutations. The pages render their own loading, empty and error states,
 * so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

export const RESULT_POLL_MS = 30_000;
export const EVALUATION_POLL_MS = 15_000;

/** True while the student should keep asking: the result is not final yet. */
export function resultStillPending(result: StudentResult | undefined): boolean {
  return result?.evaluationStatus === 'PENDING' || result?.evaluationStatus === 'PROCESSING';
}

/**
 * The student's result. While the evaluation is pending or processing the page asks again every
 * 30 seconds (the poll stops by itself on COMPLETED or FAILED, so a finished result is not
 * re-read in the background).
 */
export function useStudentResult(attemptId: string) {
  return useQuery({
    queryKey: studentResultQueryKey(attemptId),
    queryFn: ({ signal }) => examEvaluationService.fetchResult(attemptId, signal),
    enabled: attemptId !== '',
    staleTime: 0,
    refetchInterval: (query) => (resultStillPending(query.state.data) ? RESULT_POLL_MS : false),
    refetchOnWindowFocus: false,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** True while an evaluation job or a ranking run is unfinished (the admin page keeps refreshing). */
export function evaluationInFlight(overview: EvaluationOverview | undefined): boolean {
  if (!overview) return false;
  const { queued, processing, retrying } = overview.evaluation;
  return queued + processing + retrying > 0 || overview.ranking?.status === 'RUNNING';
}

export function useEvaluationOverview(examId: string) {
  return useQuery({
    queryKey: evaluationQueryKey(examId),
    queryFn: ({ signal }) => examEvaluationService.fetchOverview(examId, signal),
    enabled: examId !== '',
    refetchInterval: (query) => (evaluationInFlight(query.state.data) ? EVALUATION_POLL_MS : false),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Every action re-reads the overview: what the server now holds is the only truth. */
function useEvaluationAction<TInput, TResult>(
  examId: string,
  action: (input: TInput) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: evaluationQueryKey(examId) }),
  });
}

export function useRetryFailedJobs(examId: string) {
  return useEvaluationAction(examId, () => examEvaluationService.retryFailed(examId));
}

export function useRunRankings(examId: string) {
  return useEvaluationAction(examId, () => examEvaluationService.runRankings(examId));
}

export function usePublishResults(examId: string) {
  return useEvaluationAction(examId, () => examEvaluationService.publish(examId));
}

export function useReEvaluate(examId: string) {
  return useEvaluationAction(examId, (input: ReEvaluationInput) =>
    examEvaluationService.reEvaluate(examId, input),
  );
}
