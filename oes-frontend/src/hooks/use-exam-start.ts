import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  examIdentityService,
  identityVerificationQueryKey,
} from '@/services/student-exam-start/exam-identity-service';
import {
  examInstructionsQueryKey,
  studentExamStartService,
} from '@/services/student-exam-start/student-exam-start-service';
import { type SystemCheckLog } from '@/types/exam-eligibility';
import { type EvidenceSubmission, type IdentityVerification } from '@/types/exam-identity';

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
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: examInstructionsQueryKey(examId) }),
        queryClient.invalidateQueries({ queryKey: identityVerificationQueryKey(examId) }),
      ]);
    },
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

/**
 * The exam's identity verification: the requirements, the server's outcome and the start gate.
 * Never served from a cache (a reviewer's decision or an outcome can change it), and re-read
 * while a selfie is being checked so the page follows the server's state.
 */
export function useIdentityVerification(examId: string, enabled = true) {
  return useQuery({
    queryKey: identityVerificationQueryKey(examId),
    queryFn: ({ signal }) => examIdentityService.fetchIdentityVerification(examId, signal),
    enabled: enabled && examId !== '',
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.status === 'IN_PROGRESS' ? 3000 : false),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/**
 * Submits a selfie or an ID card image. Never retried; the server's answer replaces the cached
 * state, and the instructions are re-read whatever happened.
 */
function useEvidenceMutation(
  examId: string,
  send: (examId: string, submission: EvidenceSubmission) => Promise<IdentityVerification>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (submission: EvidenceSubmission) => send(examId, submission),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: (verification) => {
      queryClient.setQueryData(identityVerificationQueryKey(examId), verification);
    },
    onError: () =>
      queryClient.invalidateQueries({ queryKey: identityVerificationQueryKey(examId) }),
  });
}

export function useSubmitSelfie(examId: string) {
  return useEvidenceMutation(examId, (id, submission) =>
    examIdentityService.submitSelfie(id, submission),
  );
}

export function useSubmitIdCard(examId: string) {
  return useEvidenceMutation(examId, (id, submission) =>
    examIdentityService.submitIdCard(id, submission),
  );
}
