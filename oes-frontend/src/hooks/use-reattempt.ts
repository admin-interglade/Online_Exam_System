import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  REATTEMPT_QUERY_KEY,
  REATTEMPT_RULES_QUERY_KEY,
  reattemptKeys,
  reattemptRuleKeys,
  reattemptService,
} from '@/services/reattempt/reattempt-service';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import { type ReattemptRuleInput } from '@/types/reattempt';

/**
 * Level 1 re-attempt queries and mutations. The pages render their own loading and error states,
 * so the global error toast is suppressed. Registering and ordering are never retried: a repeated
 * click is made safe by the Idempotency-Key and by the page, not by blind retries.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** How often a registration whose payment is being confirmed is re-read. */
export const REGISTRATION_POLL_MS = 3_000;

/** The server's eligibility answer. `enabled` lets the dashboard skip it without permission. */
export function useReattemptEligibility(enabled = true) {
  return useQuery({
    queryKey: reattemptKeys.eligibility(),
    queryFn: ({ signal }) => reattemptService.fetchEligibility(signal),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useReattemptCycles(enabled: boolean) {
  return useQuery({
    queryKey: reattemptKeys.cycles(),
    queryFn: ({ signal }) => reattemptService.fetchCycles(signal),
    enabled,
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/**
 * One registration's status. While `poll` is on and the server still says PENDING_PAYMENT it is
 * re-read until it turns REGISTERED or PAYMENT_FAILED: only the server confirms a registration.
 */
export function useReattemptRegistration(registrationId: string | null, poll: boolean) {
  return useQuery({
    queryKey: reattemptKeys.registration(registrationId ?? ''),
    queryFn: ({ signal }) => reattemptService.fetchRegistration(registrationId ?? '', signal),
    enabled: registrationId !== null,
    staleTime: 0,
    refetchInterval: (query) =>
      poll && query.state.data?.status === 'PENDING_PAYMENT' ? REGISTRATION_POLL_MS : false,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAttemptHistory() {
  return useQuery({
    queryKey: reattemptKeys.history(),
    queryFn: ({ signal }) => reattemptService.fetchAttemptHistory(signal),
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Re-reads everything a registration changes: eligibility, cycles, history and the dashboard. */
export function useRefreshReattempt() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: REATTEMPT_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: reattemptKeys.history() }),
      queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY }),
    ]);
}

export function useRegisterReattempt() {
  return useMutation({
    mutationFn: (request: { examId: string; idempotencyKey: string }) =>
      reattemptService.register(request.examId, request.idempotencyKey),
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

export function useCreateReattemptOrder() {
  return useMutation({
    mutationFn: (examId: string) => reattemptService.createOrder(examId),
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

/* ------------------------------ Admin rules ------------------------------ */

/** The active rule of the Level 1 default (`examId` null) or of one exam. */
export function useReattemptRule(examId: string | null) {
  return useQuery({
    queryKey: reattemptRuleKeys.active(examId),
    queryFn: ({ signal }) => reattemptService.fetchRule(examId, signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useReattemptRuleHistory(examId: string | null) {
  return useQuery({
    queryKey: reattemptRuleKeys.history(examId),
    queryFn: ({ signal }) => reattemptService.fetchRuleHistory(examId, signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Saves a new rule version, then re-reads the rule and its history. Never retried. */
export function useSaveReattemptRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReattemptRuleInput) => reattemptService.saveRule(input),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REATTEMPT_RULES_QUERY_KEY }),
  });
}
