import { http } from '@/services/api/api-client';
import { REATTEMPT_ENDPOINTS } from '@/services/endpoints';
import {
  type AttemptHistoryItem,
  type ReattemptCycle,
  type ReattemptEligibility,
  type ReattemptOrder,
  type ReattemptRegistration,
  type ReattemptRegistrationStatusView,
  type ReattemptRule,
  type ReattemptRuleInput,
  type RuleSaveResult,
} from '@/types/reattempt';

import {
  parseAttemptHistory,
  parseCycles,
  parseEligibility,
  parseOrder,
  parseRegistration,
  parseRegistrationStatus,
  parseRule,
  parseRuleHistory,
  parseRuleSave,
} from './reattempt-parsers';

export const REATTEMPT_QUERY_KEY = ['student', 'level-1', 'reattempt'] as const;
export const reattemptKeys = {
  eligibility: () => [...REATTEMPT_QUERY_KEY, 'eligibility'] as const,
  cycles: () => [...REATTEMPT_QUERY_KEY, 'cycles'] as const,
  registration: (registrationId: string) =>
    [...REATTEMPT_QUERY_KEY, 'registration', registrationId] as const,
  history: () => ['student', 'level-1', 'attempt-history'] as const,
};

export const REATTEMPT_RULES_QUERY_KEY = ['admin', 'level-1', 'reattempt-rules'] as const;
export const reattemptRuleKeys = {
  active: (examId: string | null) => [...REATTEMPT_RULES_QUERY_KEY, 'active', examId] as const,
  history: (examId: string | null) => [...REATTEMPT_RULES_QUERY_KEY, 'history', examId] as const,
};

export const REATTEMPT_NOT_ELIGIBLE_CODE = 'REATTEMPT_NOT_ELIGIBLE';
export const REGISTRATION_CLOSED_CODE = 'REGISTRATION_CLOSED';
export const REGISTRATION_NOT_PAYABLE_CODE = 'REGISTRATION_NOT_PAYABLE';
export const INSUFFICIENT_QUESTIONS_CODE = 'INSUFFICIENT_NEW_QUESTIONS';

const ruleParams = (examId: string | null) => (examId ? { examId } : undefined);

/**
 * Level 1 re-attempt. The server decides eligibility, dates, fee and attempt number; the student
 * is the session and no amount, student id or attempt number is ever sent.
 */
export const reattemptService = {
  async fetchEligibility(signal?: AbortSignal): Promise<ReattemptEligibility> {
    return parseEligibility(await http.get<unknown>(REATTEMPT_ENDPOINTS.eligibility, { signal }));
  },

  async fetchCycles(signal?: AbortSignal): Promise<ReattemptCycle[]> {
    return parseCycles(await http.get<unknown>(REATTEMPT_ENDPOINTS.cycles, { signal }));
  },

  /**
   * The same `idempotencyKey` is sent for every retry of one click-intent, so a repeated call
   * returns the existing registration instead of a second one.
   */
  async register(examId: string, idempotencyKey: string): Promise<ReattemptRegistration> {
    return parseRegistration(
      await http.post<unknown>(
        REATTEMPT_ENDPOINTS.register,
        { examId },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      ),
    );
  },

  /** The payment order for a pending or unpaid registration (retry after a declined payment). */
  async createOrder(examId: string): Promise<ReattemptOrder> {
    return parseOrder(await http.post<unknown>(REATTEMPT_ENDPOINTS.createOrder, { examId }));
  },

  async fetchRegistration(
    registrationId: string,
    signal?: AbortSignal,
  ): Promise<ReattemptRegistrationStatusView> {
    return parseRegistrationStatus(
      await http.get<unknown>(REATTEMPT_ENDPOINTS.registration(registrationId), { signal }),
    );
  },

  async fetchAttemptHistory(signal?: AbortSignal): Promise<AttemptHistoryItem[]> {
    return parseAttemptHistory(
      await http.get<unknown>(REATTEMPT_ENDPOINTS.attemptHistory, { signal }),
    );
  },

  /* ------------------------------ Admin rules ------------------------------ */

  async fetchRule(examId: string | null, signal?: AbortSignal): Promise<ReattemptRule> {
    return parseRule(
      await http.get<unknown>(REATTEMPT_ENDPOINTS.rules, { signal, params: ruleParams(examId) }),
    );
  },

  async fetchRuleHistory(examId: string | null, signal?: AbortSignal): Promise<ReattemptRule[]> {
    return parseRuleHistory(
      await http.get<unknown>(REATTEMPT_ENDPOINTS.rules, {
        signal,
        params: { ...ruleParams(examId), history: true },
      }),
    );
  },

  async saveRule(input: ReattemptRuleInput): Promise<RuleSaveResult> {
    return parseRuleSave(await http.put<unknown>(REATTEMPT_ENDPOINTS.rules, input));
  },
};
