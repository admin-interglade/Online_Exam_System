import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  levelEligibilityQueryKey,
  levelEligibilityService,
  levelInvitationQueryKey,
  levelInvitationService,
} from '@/services/level-eligibility/level-eligibility-service';
import { type EligibilityQuery, type GrantInput } from '@/types/level-eligibility';

/**
 * Next-level eligibility queries and mutations. The pages render their own loading and error
 * states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** The student's invitation for a level. Eligibility changes rarely: no polling. */
export function useLevelInvitation(level: number, enabled = true) {
  return useQuery({
    queryKey: levelInvitationQueryKey(level),
    queryFn: ({ signal }) => levelInvitationService.fetchInvitation(level, signal),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useEligibilityList(examId: string, query: EligibilityQuery) {
  return useQuery({
    queryKey: levelEligibilityQueryKey(examId, query),
    queryFn: ({ signal }) => levelEligibilityService.fetchPage(examId, query, signal),
    enabled: examId !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function useEligibilityAction<TInput, TResult>(
  examId: string,
  action: (input: TInput) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: levelEligibilityQueryKey(examId) }),
  });
}

export function useGrantEligibility(examId: string) {
  return useEligibilityAction(examId, (input: GrantInput) =>
    levelEligibilityService.grant(examId, input),
  );
}

export function useRevokeEligibility(examId: string) {
  return useEligibilityAction(examId, (input: { eligibilityId: string; reason: string }) =>
    levelEligibilityService.revoke(examId, input.eligibilityId, input.reason),
  );
}

export function useSyncEligibility(examId: string) {
  return useEligibilityAction(examId, () => levelEligibilityService.sync(examId));
}
