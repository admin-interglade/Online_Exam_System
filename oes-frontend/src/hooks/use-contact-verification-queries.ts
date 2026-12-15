import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  CONTACT_VERIFICATION_QUERY_KEYS,
  contactVerificationService,
} from '@/services/registration/contact-verification-service';
import { type ContactType } from '@/types/contact-verification';

/** The verification page renders every error inline, so the global toast is suppressed. */
const INLINE_ERRORS_META = { suppressErrorNotification: true } as const;

/**
 * The backend's verification state. Always refetched after any send, resend or verify (success
 * or failure), so attempts, resends and cooldowns shown are the server's, never guessed.
 */
export function useVerificationStatus() {
  return useQuery({
    queryKey: CONTACT_VERIFICATION_QUERY_KEYS.status(),
    queryFn: ({ signal }) => contactVerificationService.fetchStatus(signal),
    // 4xx (e.g. 401: no registration in this browser) will not change on retry.
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    staleTime: 0,
    meta: INLINE_ERRORS_META,
  });
}

function useRefreshStatus() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: CONTACT_VERIFICATION_QUERY_KEYS.status() });
}

/** Mutations are never retried automatically: each request may count against a limit. */
export function useSendOtp() {
  const refresh = useRefreshStatus();
  return useMutation({
    mutationFn: (type: ContactType) => contactVerificationService.sendOtp(type),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSettled: refresh,
  });
}

export function useResendOtp() {
  const refresh = useRefreshStatus();
  return useMutation({
    mutationFn: (verificationId: string) => contactVerificationService.resendOtp(verificationId),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSettled: refresh,
  });
}

export function useVerifyOtp() {
  const refresh = useRefreshStatus();
  return useMutation({
    mutationFn: ({ verificationId, otp }: { verificationId: string; otp: string }) =>
      contactVerificationService.verifyOtp(verificationId, otp),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSettled: refresh,
  });
}

export function useVerifyMobileWidget() {
  const refresh = useRefreshStatus();
  return useMutation({
    mutationFn: (accessToken: string) => contactVerificationService.verifyMobileWidget(accessToken),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSettled: refresh,
  });
}
