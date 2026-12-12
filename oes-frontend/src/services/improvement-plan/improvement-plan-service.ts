import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { IMPROVEMENT_PLAN_ENDPOINTS } from '@/services/endpoints';
import {
  type ActivityInput,
  type MaterialProgress,
  type PlanProgress,
  type PlanResult,
  type PlanSummary,
  type PracticeStart,
  type ProgressHistoryPoint,
  type RefreshResult,
} from '@/types/improvement-plan';

import {
  parseActivityProgress,
  parseImprovementPlan,
  parsePlanHistory,
  parsePlanProgress,
  parsePracticeStart,
  parseProgressHistory,
  parseRefresh,
  readNotAvailableReason,
} from './improvement-plan-parsers';

export const NOT_AVAILABLE_CODE = 'IMPROVEMENT_PLAN_NOT_AVAILABLE';
export const ACTIVITY_NOT_ELIGIBLE_CODE = 'ACTIVITY_NOT_ELIGIBLE';

export const IMPROVEMENT_PLAN_QUERY_KEY = ['student', 'improvement-plan'] as const;
export const improvementPlanKeys = {
  plan: (planId: string | null) => [...IMPROVEMENT_PLAN_QUERY_KEY, 'plan', planId] as const,
  plans: () => [...IMPROVEMENT_PLAN_QUERY_KEY, 'plans'] as const,
  progress: (planId: string | null) => [...IMPROVEMENT_PLAN_QUERY_KEY, 'progress', planId] as const,
  history: (planId: string | null) => [...IMPROVEMENT_PLAN_QUERY_KEY, 'history', planId] as const,
};

const planParams = (planId: string | null) => (planId ? { planId } : undefined);

/** The student's improvement plan. The student is the session; no id of theirs is ever sent. */
export const improvementPlanService = {
  /** A student without a plan is an answer (with a reason), not an error. */
  async fetchPlan(planId: string | null, signal?: AbortSignal): Promise<PlanResult> {
    try {
      const payload = await http.get<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.plan, {
        signal,
        params: planParams(planId),
      });
      return { kind: 'plan', plan: parseImprovementPlan(payload) };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && error.code === NOT_AVAILABLE_CODE) {
        return { kind: 'unavailable', reason: readNotAvailableReason(error.errorBody) };
      }
      throw error;
    }
  },

  async fetchPlans(signal?: AbortSignal): Promise<PlanSummary[]> {
    return parsePlanHistory(await http.get<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.plans, { signal }));
  },

  async fetchProgress(planId: string | null, signal?: AbortSignal): Promise<PlanProgress> {
    return parsePlanProgress(
      await http.get<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.progress, {
        signal,
        params: planParams(planId),
      }),
    );
  },

  async fetchProgressHistory(
    planId: string | null,
    signal?: AbortSignal,
  ): Promise<ProgressHistoryPoint[]> {
    return parseProgressHistory(
      await http.get<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.progressHistory, {
        signal,
        params: planParams(planId),
      }),
    );
  },

  /** Refreshes the active plan. Never retried: the server decides whether anything is new. */
  async refresh(): Promise<RefreshResult> {
    return parseRefresh(await http.post<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.refresh, {}));
  },

  /** 422 ACTIVITY_NOT_ELIGIBLE means the engagement rules are not met yet. */
  async recordActivity(input: ActivityInput): Promise<MaterialProgress> {
    const { materialId, ...body } = input;
    return parseActivityProgress(
      await http.post<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.materialActivity(materialId), body),
    );
  },

  /** Creates the practice attempt (or resumes it); the existing practice runner takes over. */
  async startPractice(practiceTestId: string): Promise<PracticeStart> {
    return parsePracticeStart(
      await http.post<unknown>(IMPROVEMENT_PLAN_ENDPOINTS.startPractice(practiceTestId), {}),
    );
  },
};
