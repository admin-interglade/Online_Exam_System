import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { adminSupportService, supportKey } from '@/services/admin-support/admin-support-service';
import { type ApiError } from '@/services/api/api-error';
import { type TimelineQuery } from '@/types/admin-support';

/**
 * Support lookups. The pages render their own loading and error states, so the global error
 * toast is suppressed. Results stay in memory only briefly (never in browser storage) because
 * they describe one student's activity.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const KEEP_MS = 60_000;

/** Only a server failure is retried; a 400, 403 or 404 would answer the same again. */
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

export function useStudentAttempts(studentId: string | null) {
  return useQuery({
    queryKey: supportKey('student', studentId),
    queryFn: ({ signal }) => adminSupportService.studentAttempts(studentId ?? '', signal),
    enabled: studentId !== null,
    retry: retryServerErrors,
    gcTime: KEEP_MS,
    staleTime: 0,
    meta: OWN_ERROR_UI,
  });
}

export function useAttemptTimeline(query: TimelineQuery) {
  return useQuery({
    queryKey: supportKey('timeline', query),
    queryFn: ({ signal }) => adminSupportService.attemptTimeline(query, signal),
    enabled: query.attemptId !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    gcTime: KEEP_MS,
    staleTime: 0,
    meta: OWN_ERROR_UI,
  });
}
