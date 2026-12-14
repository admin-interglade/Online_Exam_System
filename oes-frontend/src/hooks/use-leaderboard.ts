import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  ADMIN_LEADERBOARD_QUERY_KEY,
  LEADERBOARD_QUERY_KEY,
  leaderboardOptionsQueryKey,
  leaderboardQueryKey,
  leaderboardRulesQueryKey,
  leaderboardService,
  leaderboardStatusQueryKey,
} from '@/services/leaderboard/leaderboard-service';
import { type LeaderboardQuery, type RankingRule } from '@/types/leaderboard';

/**
 * Leaderboard queries and mutations. Pages render their own loading, empty, unpublished and
 * error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** Published rankings change only on (re)publication: a minute of reuse saves repeat requests. */
const LEADERBOARD_STALE_MS = 60_000;

export function useLeaderboard(query: LeaderboardQuery) {
  return useQuery({
    queryKey: leaderboardQueryKey(query),
    queryFn: ({ signal }) => leaderboardService.leaderboard(query, signal),
    // Keeps the current page on screen (dimmed) while the next one loads.
    placeholderData: keepPreviousData,
    staleTime: LEADERBOARD_STALE_MS,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useLeaderboardOptions(examCycleId: string | null, level: string | null) {
  return useQuery({
    queryKey: leaderboardOptionsQueryKey(examCycleId, level),
    queryFn: ({ signal }) => leaderboardService.options(examCycleId, level, signal),
    placeholderData: keepPreviousData,
    staleTime: LEADERBOARD_STALE_MS,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useLeaderboardRules(examId: string) {
  return useQuery({
    queryKey: leaderboardRulesQueryKey(examId),
    queryFn: ({ signal }) => leaderboardService.rules(examId, signal),
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useSaveLeaderboardRules(examId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { ruleVersion: number; rules: readonly RankingRule[] }) =>
      leaderboardService.saveRules(examId, input.ruleVersion, input.rules),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: (saved) => queryClient.setQueryData(leaderboardRulesQueryKey(examId), saved),
    // What the server now holds is the only truth (also after a conflict).
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [...ADMIN_LEADERBOARD_QUERY_KEY, examId] }),
  });
}

/** Status; polls every 5 s while a calculation runs. */
export function useLeaderboardStatus(examId: string) {
  return useQuery({
    queryKey: leaderboardStatusQueryKey(examId),
    queryFn: ({ signal }) => leaderboardService.status(examId, signal),
    refetchInterval: (query) =>
      query.state.data?.latest?.status === 'CALCULATING' ? 5_000 : false,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function useAdminAction<TInput, TResult>(
  examId: string,
  action: (input: TInput) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: [...ADMIN_LEADERBOARD_QUERY_KEY, examId] });
      // A new publication changes what students see.
      await queryClient.invalidateQueries({ queryKey: LEADERBOARD_QUERY_KEY });
    },
  });
}

export function useCalculateRankings(examId: string) {
  return useAdminAction(examId, () => leaderboardService.calculate(examId));
}

export function usePublishLeaderboard(examId: string) {
  return useAdminAction(examId, (rankingVersion: number) =>
    leaderboardService.publish(examId, rankingVersion),
  );
}
