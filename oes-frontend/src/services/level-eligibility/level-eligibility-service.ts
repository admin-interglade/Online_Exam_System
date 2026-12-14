import { http } from '@/services/api/api-client';
import {
  LEVEL_ELIGIBILITY_ENDPOINTS as ADMIN,
  STUDENT_LEVEL_ENDPOINTS,
} from '@/services/endpoints';
import {
  type EligibilityPage,
  type EligibilityQuery,
  type GrantInput,
  type LevelInvitation,
  type SyncResult,
} from '@/types/level-eligibility';

import {
  parseEligibilityPage,
  parseLevelInvitation,
  parseSyncResult,
} from './level-eligibility-parsers';

export const LEVEL_INVITATION_QUERY_KEY = ['student', 'level-invitation'] as const;
export const levelInvitationQueryKey = (level: number) =>
  [...LEVEL_INVITATION_QUERY_KEY, level] as const;

export const LEVEL_ELIGIBILITY_QUERY_KEY = ['level-eligibility'] as const;
export const levelEligibilityQueryKey = (examId: string, query?: EligibilityQuery) =>
  query
    ? ([...LEVEL_ELIGIBILITY_QUERY_KEY, examId, query] as const)
    : ([...LEVEL_ELIGIBILITY_QUERY_KEY, examId] as const);

export function eligibilityParams(query: EligibilityQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
  };
  if (query.status) params.status = query.status;
  if (query.search.trim() !== '') params.search = query.search.trim();
  return params;
}

/** Student side. Only Level 2 has its own endpoint today; the page is parameterized by level. */
export const levelInvitationService = {
  async fetchInvitation(level: number, signal?: AbortSignal): Promise<LevelInvitation> {
    if (level !== 2)
      throw new RangeError(`No invitation endpoint exists for level ${String(level)}`);
    return parseLevelInvitation(
      await http.get<unknown>(STUDENT_LEVEL_ENDPOINTS.level2, { signal }),
    );
  },
};

/**
 * Admin side. Every call throws ApiError; the lists are re-read after a change because what the
 * server now holds is the only truth.
 */
export const levelEligibilityService = {
  async fetchPage(
    examId: string,
    query: EligibilityQuery,
    signal?: AbortSignal,
  ): Promise<EligibilityPage> {
    return parseEligibilityPage(
      await http.get<unknown>(ADMIN.collection(examId), {
        signal,
        params: eligibilityParams(query),
      }),
    );
  },

  async grant(examId: string, input: GrantInput): Promise<void> {
    await http.post<unknown>(ADMIN.collection(examId), {
      studentId: input.studentId,
      reason: input.reason,
      ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    });
  },

  async revoke(examId: string, eligibilityId: string, reason: string): Promise<void> {
    await http.post<unknown>(ADMIN.revoke(examId, eligibilityId), { reason });
  },

  async sync(examId: string): Promise<SyncResult> {
    return parseSyncResult(await http.post<unknown>(ADMIN.sync(examId), {}));
  },
};
