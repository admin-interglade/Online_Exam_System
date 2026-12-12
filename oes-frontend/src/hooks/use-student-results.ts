import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  studentAnalyticsQueryKey,
  studentResultsQueryKey,
  studentResultsService,
} from '@/services/student-results/student-results-service';
import { type ResultFilters, type StudentResultsQuery } from '@/types/student-results';

const retryReads = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/**
 * The signed-in student's practice history, with its summary. Kept while the next page, filter
 * or sort loads, and re-read when the window regains focus (a test finished in another tab shows
 * up). A submission invalidates it (see `useSubmitPracticeAttempt`).
 */
export function useStudentResults(query: StudentResultsQuery) {
  return useQuery({
    queryKey: studentResultsQueryKey(query),
    queryFn: ({ signal }) => studentResultsService.fetchResults(query, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    retry: retryReads,
    meta: { suppressErrorNotification: true },
  });
}

/**
 * Score trend, topic performance and study materials for the same filters as the history. It
 * has its own loading and error state, so a failure here never hides the history. Idle until
 * `enabled` (there is no analytics without a history).
 */
export function useStudentAnalytics(filters: ResultFilters, enabled: boolean) {
  return useQuery({
    queryKey: studentAnalyticsQueryKey(filters),
    queryFn: ({ signal }) => studentResultsService.fetchAnalytics(filters, signal),
    enabled,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    retry: retryReads,
    meta: { suppressErrorNotification: true },
  });
}
