import { useMutation, useQuery } from '@tanstack/react-query';

import {
  REGISTRATION_QUERY_KEYS,
  registrationService,
} from '@/services/registration/registration-service';
import { type RegisterStudentRequest } from '@/types/registration';

/** The registration page renders its own errors, so the global error toast is suppressed. */
const INLINE_ERRORS_META = { suppressErrorNotification: true } as const;

/** Portal Admins can add schools at any time; refresh the list every few minutes. */
const OPTIONS_STALE_TIME_MS = 5 * 60 * 1000;

export function useRegistrationOptions() {
  return useQuery({
    queryKey: REGISTRATION_QUERY_KEYS.options(),
    queryFn: ({ signal }) => registrationService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_TIME_MS,
    meta: INLINE_ERRORS_META,
  });
}

/** Never retried: a retry after a timeout could hit the duplicate check with the user's own account. */
export function useRegisterStudent() {
  return useMutation({
    mutationFn: (request: RegisterStudentRequest) => registrationService.register(request),
    retry: false,
    meta: INLINE_ERRORS_META,
  });
}
