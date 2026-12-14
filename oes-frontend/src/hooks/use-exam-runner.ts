import { useMutation, useQuery } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  examAttemptQueryKey,
  examResumeQueryKey,
  examRunnerService,
} from '@/services/student-exam-runner/exam-runner-service';
import { type ProctorEventInput, type RunnerAnswer } from '@/types/exam-runner';

export const submissionReceiptQueryKey = (attemptId: string) =>
  [...examAttemptQueryKey(attemptId), 'receipt'] as const;

const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
/**
 * The exam screen must see a lost connection as an error (so the answer queue can keep and retry
 * the work), never have a request silently wait until the browser says it is online again.
 */
const ALWAYS_TRY = 'always' as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/**
 * The attempt as the server holds it: questions, saved answers and statuses. Read again on every
 * visit and never refetched behind the student's back: the screen owns it once loaded (a reload
 * of the page is the recovery path).
 */
export function useExamAttempt(attemptId: string, enabled = true) {
  return useQuery({
    queryKey: examAttemptQueryKey(attemptId),
    queryFn: ({ signal }) => examRunnerService.fetchAttempt(attemptId, signal),
    enabled: enabled && attemptId !== '',
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: retryServerErrors,
    networkMode: ALWAYS_TRY,
    meta: OWN_ERROR_UI,
  });
}

/**
 * Opens (or continues, or resumes) this tab's session before the attempt is read. Asking again is
 * safe: the same tab's session is only "continued". Only a temporary failure is retried; a refusal
 * (resume limit, policy, other window) is final and shown as it is.
 */
export function useExamResume(attemptId: string) {
  return useQuery({
    queryKey: examResumeQueryKey(attemptId),
    queryFn: ({ signal }) => examRunnerService.resume(attemptId, signal),
    enabled: attemptId !== '',
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: retryServerErrors,
    networkMode: ALWAYS_TRY,
    meta: OWN_ERROR_UI,
  });
}

/**
 * The writes of the exam screen. None retries by itself: the autosave queue decides what is
 * sent again, and an error here is handled by the screen (never a generic toast).
 */
export function useExamRunnerActions(attemptId: string) {
  const options = { retry: false, networkMode: ALWAYS_TRY, meta: OWN_ERROR_UI } as const;
  const saveAnswer = useMutation({
    mutationFn: (input: { questionId: string; answer: RunnerAnswer | null }) =>
      examRunnerService.saveAnswer(attemptId, input.questionId, input.answer),
    ...options,
  });
  const setReview = useMutation({
    mutationFn: (input: { questionId: string; markedForReview: boolean }) =>
      examRunnerService.setReview(attemptId, input.questionId, input.markedForReview),
    ...options,
  });
  const navigate = useMutation({
    mutationFn: (questionId: string) => examRunnerService.navigate(attemptId, questionId),
    ...options,
  });
  const submit = useMutation({
    mutationFn: (type: 'MANUAL' | 'AUTO') => examRunnerService.submit(attemptId, type),
    ...options,
  });
  const proctorEvent = useMutation({
    mutationFn: (event: ProctorEventInput) =>
      examRunnerService.recordProctorEvent(attemptId, event),
    ...options,
  });
  return { saveAnswer, setReview, navigate, submit, proctorEvent };
}

/**
 * The receipt of a finished attempt. Never blocks the page that shows it: a failure only means
 * the receipt details are not shown yet (retry is offered by the receipt page).
 */
export function useSubmissionReceipt(attemptId: string, enabled = true) {
  return useQuery({
    queryKey: submissionReceiptQueryKey(attemptId),
    queryFn: ({ signal }) => examRunnerService.fetchSubmissionReceipt(attemptId, signal),
    enabled: enabled && attemptId !== '',
    staleTime: Infinity,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
    retry: (failureCount: number, error: ApiError) => !error.isClientError && failureCount < 3,
    networkMode: ALWAYS_TRY,
    meta: OWN_ERROR_UI,
  });
}
