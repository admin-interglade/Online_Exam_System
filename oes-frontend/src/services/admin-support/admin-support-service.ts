import { http } from '@/services/api/api-client';
import { ADMIN_SUPPORT_ENDPOINTS as EP } from '@/services/endpoints/admin-support-endpoints';
import {
  type AttemptTimeline,
  type StudentAttempts,
  type TimelineQuery,
} from '@/types/admin-support';

import { parseAttemptTimeline, parseStudentAttempts } from './admin-support-parsers';

export const SUPPORT_KEY = ['admin-support'] as const;
export const supportKey = (...rest: readonly unknown[]) => [...SUPPORT_KEY, ...rest] as const;

/** The query string of one timeline request: only filters that have a value are sent. */
export function timelineParams(query: TimelineQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    limit: String(query.limit),
  };
  if (query.from) params.from = query.from;
  if (query.to) params.to = query.to;
  if (query.eventTypes.length > 0) params.eventType = query.eventTypes.join(',');
  return params;
}

/**
 * Every call throws ApiError. Only one page of a timeline is ever requested: the full event
 * history of an attempt is never loaded at once.
 */
export const adminSupportService = {
  async studentAttempts(studentId: string, signal?: AbortSignal): Promise<StudentAttempts> {
    return parseStudentAttempts(await http.get<unknown>(EP.studentAttempts(studentId), { signal }));
  },

  async attemptTimeline(query: TimelineQuery, signal?: AbortSignal): Promise<AttemptTimeline> {
    return parseAttemptTimeline(
      await http.get<unknown>(EP.attemptTimeline(query.attemptId), {
        signal,
        params: timelineParams(query),
      }),
    );
  },
};
