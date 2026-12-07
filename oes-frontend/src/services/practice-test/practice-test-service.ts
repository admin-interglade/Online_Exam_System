import { http } from '@/services/api/api-client';
import { PRACTICE_TEST_ENDPOINTS } from '@/services/endpoints';
import {
  type AnswerInput,
  type AnswerResult,
  type BeginResult,
  type PracticeAttempt,
  type PracticeAttemptStart,
  type PracticeInfo,
  type PracticeResult,
  type PracticeReview,
} from '@/types/practice-test';

import {
  parseAnswerResult,
  parseAttempt,
  parseAttemptStart,
  parseBegin,
  parsePracticeInfo,
  parseResult,
  parseReview,
  parseSubmit,
} from './practice-test-parsers';

export const PRACTICE_QUERY_KEY = ['practice-test'] as const;

export const practiceInfoQueryKey = (categoryId: string | null) =>
  [...PRACTICE_QUERY_KEY, 'info', categoryId] as const;
export const practiceAttemptQueryKey = (id: string) =>
  [...PRACTICE_QUERY_KEY, 'attempt', id] as const;
export const practiceResultQueryKey = (id: string) =>
  [...PRACTICE_QUERY_KEY, 'result', id] as const;
export const practiceReviewQueryKey = (id: string) =>
  [...PRACTICE_QUERY_KEY, 'review', id] as const;

/**
 * Practice tests. Every call throws ApiError on failure. Writes are never retried by the client:
 * creating an attempt reserves one of the day's tries, and answers are accepted once each. The
 * review (correct answers, explanations) is only requested after the attempt is completed.
 */
export const practiceTestService = {
  async fetchInfo(categoryId: string | null, signal?: AbortSignal): Promise<PracticeInfo> {
    const payload = await http.get<unknown>(PRACTICE_TEST_ENDPOINTS.info, {
      params: { testType: 'PRACTICE', ...(categoryId ? { categoryId } : {}) },
      signal,
    });
    return parsePracticeInfo(payload);
  },

  /** Creates the attempt, or returns the student's unfinished one (`resumed`). */
  async createAttempt(categoryId: string | null): Promise<PracticeAttemptStart> {
    const payload = await http.post<unknown>(PRACTICE_TEST_ENDPOINTS.attempts, {
      testType: 'PRACTICE',
      categoryId,
      sectionId: null,
    });
    return parseAttemptStart(payload);
  },

  async fetchAttempt(id: string, signal?: AbortSignal): Promise<PracticeAttempt> {
    return parseAttempt(await http.get<unknown>(PRACTICE_TEST_ENDPOINTS.attempt(id), { signal }));
  },

  async begin(id: string): Promise<BeginResult> {
    return parseBegin(await http.post<unknown>(PRACTICE_TEST_ENDPOINTS.begin(id)));
  },

  async answer(id: string, input: AnswerInput): Promise<AnswerResult> {
    return parseAnswerResult(await http.post<unknown>(PRACTICE_TEST_ENDPOINTS.answers(id), input));
  },

  async submit(id: string): Promise<void> {
    parseSubmit(await http.post<unknown>(PRACTICE_TEST_ENDPOINTS.submit(id)));
  },

  async fetchResult(id: string, signal?: AbortSignal): Promise<PracticeResult> {
    return parseResult(await http.get<unknown>(PRACTICE_TEST_ENDPOINTS.result(id), { signal }));
  },

  async fetchReview(id: string, signal?: AbortSignal): Promise<PracticeReview> {
    return parseReview(await http.get<unknown>(PRACTICE_TEST_ENDPOINTS.review(id), { signal }));
  },
};
