import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  examInstructionsQueryKey,
  studentExamStartService,
} from '@/services/student-exam-start/student-exam-start-service';
import { type SystemCheckLog } from '@/types/exam-eligibility';

const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/**
 * The instructions of one exam with the student's eligibility inside them. Never reused from a
 * cache (the server clock, a payment or a slot can change at any time) and re-read when the
 * window regains focus, so refetching it refreshes the eligibility too.
 */
export function useExamInstructions(examId: string) {
  return useQuery({
    queryKey: examInstructionsQueryKey(examId),
    queryFn: ({ signal }) => studentExamStartService.fetchInstructions(examId, signal),
    enabled: examId !== '',
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Records the declaration; the instructions are re-read once the server confirmed it. */
export function useRecordExamConsent(examId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (version: string) => studentExamStartService.recordConsent(examId, version),
    retry: false,
    meta: OWN_ERROR_UI,
    // A refused version (409) means the text changed: reading it again is the fix.
    onSettled: () => queryClient.invalidateQueries({ queryKey: examInstructionsQueryKey(examId) }),
  });
}

/**
 * Starts the exam. Never retried (a second request must not race the first), and whatever the
 * outcome the instructions are re-read: a refusal shows the checks as they are now.
 */
export function useStartExam(examId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => studentExamStartService.startExam(examId),
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: examInstructionsQueryKey(examId) }),
  });
}

/** Sends what the system check found. Best effort: it never retries and never blocks anything. */
export function useLogSystemCheck(examId: string) {
  return useMutation({
    mutationFn: (log: SystemCheckLog) => studentExamStartService.logSystemCheck(examId, log),
    retry: false,
    meta: OWN_ERROR_UI,
  });
}
