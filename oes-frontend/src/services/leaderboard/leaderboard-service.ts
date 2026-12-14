import { http } from '@/services/api/api-client';
import {
  ADMIN_LEADERBOARD_ENDPOINTS as ADMIN,
  STUDENT_LEADERBOARD_ENDPOINTS as STUDENT,
} from '@/services/endpoints';
import {
  type CalculationResult,
  type Leaderboard,
  type LeaderboardOptions,
  type LeaderboardQuery,
  type LeaderboardRules,
  type LeaderboardStatus,
  type RankingRule,
} from '@/types/leaderboard';

import {
  parseCalculation,
  parseLeaderboard,
  parseLeaderboardOptions,
  parseLeaderboardRules,
  parseLeaderboardStatus,
} from './leaderboard-parsers';

export const LEADERBOARD_QUERY_KEY = ['student', 'leaderboard'] as const;
export const ADMIN_LEADERBOARD_QUERY_KEY = ['admin', 'leaderboard'] as const;

export const leaderboardQueryKey = (query: LeaderboardQuery) =>
  [...LEADERBOARD_QUERY_KEY, 'page', query] as const;
export const leaderboardOptionsQueryKey = (examCycleId: string | null, level: string | null) =>
  [...LEADERBOARD_QUERY_KEY, 'options', { examCycleId, level }] as const;
export const leaderboardRulesQueryKey = (examId: string) =>
  [...ADMIN_LEADERBOARD_QUERY_KEY, examId, 'rules'] as const;
export const leaderboardStatusQueryKey = (examId: string) =>
  [...ADMIN_LEADERBOARD_QUERY_KEY, examId, 'status'] as const;

/** Query parameters of the student leaderboard: empty filters are left out. */
export function leaderboardParams(query: LeaderboardQuery): Record<string, string | number> {
  const params: Record<string, string | number> = {
    scope: query.scope,
    page: query.page,
    pageSize: query.pageSize,
  };
  if (query.examCycleId) params.examCycleId = query.examCycleId;
  if (query.level) params.level = query.level;
  if (query.categoryId) params.categoryId = query.categoryId;
  if (query.schoolId) params.schoolId = query.schoolId;
  if (query.regionId) params.regionId = query.regionId;
  return params;
}

/** Leaderboard calls. Every call throws ApiError; ranks and names come only from the server. */
export const leaderboardService = {
  async leaderboard(query: LeaderboardQuery, signal?: AbortSignal): Promise<Leaderboard> {
    return parseLeaderboard(
      await http.get<unknown>(STUDENT.leaderboard, { signal, params: leaderboardParams(query) }),
    );
  },

  async options(
    examCycleId: string | null,
    level: string | null,
    signal?: AbortSignal,
  ): Promise<LeaderboardOptions> {
    const params: Record<string, string> = {};
    if (examCycleId) params.examCycleId = examCycleId;
    if (level) params.level = level;
    return parseLeaderboardOptions(await http.get<unknown>(STUDENT.options, { signal, params }));
  },

  async rules(examId: string, signal?: AbortSignal): Promise<LeaderboardRules> {
    return parseLeaderboardRules(await http.get<unknown>(ADMIN.rules(examId), { signal }));
  },

  /** `ruleVersion` is the version being edited (the server refuses a stale one). */
  async saveRules(
    examId: string,
    ruleVersion: number,
    rules: readonly RankingRule[],
  ): Promise<LeaderboardRules> {
    return parseLeaderboardRules(
      await http.put<unknown>(ADMIN.rules(examId), {
        ruleVersion,
        rules: rules.map((rule) => ({
          field: rule.field,
          direction: rule.direction,
          priority: rule.priority,
          ...(rule.field === 'SECTION_SCORE' ? { sectionPosition: rule.sectionPosition } : {}),
        })),
      }),
    );
  },

  async status(examId: string, signal?: AbortSignal): Promise<LeaderboardStatus> {
    return parseLeaderboardStatus(await http.get<unknown>(ADMIN.status(examId), { signal }));
  },

  async calculate(examId: string): Promise<CalculationResult> {
    return parseCalculation(await http.post<unknown>(ADMIN.calculate(examId)));
  },

  async publish(examId: string, rankingVersion: number): Promise<LeaderboardStatus> {
    return parseLeaderboardStatus(
      await http.post<unknown>(ADMIN.publish(examId), { rankingVersion, confirm: true }),
    );
  },
};
