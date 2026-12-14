import { useCallback } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  MY_EXAMS_QUERY_KEY,
  myExamsQueryKey,
  myExamsService,
} from '@/services/my-exams/my-exams-service';
import { type MyExamsQuery } from '@/types/my-exams';

/** The page renders its own loading and error states, so the global error toast is suppressed. */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/**
 * One tab's page of the student's exams. Only the selected tab is requested, and the previous
 * page stays on screen while the next one loads. Nothing is persisted: results live only in
 * memory (React Query's cache), never in browser storage.
 */
export function useMyExams(query: MyExamsQuery) {
  return useQuery({
    queryKey: myExamsQueryKey(query),
    queryFn: ({ signal }) => myExamsService.fetchMyExams(query, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Asks for fresh exam states (a window opened or closed on screen, a start was refused). */
export function useRefreshMyExams() {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: MY_EXAMS_QUERY_KEY }),
    [queryClient],
  );
}
