import { http } from '@/services/api/api-client';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { PROCTORING_REVIEW_ENDPOINTS } from '@/services/endpoints';
import {
  type AttemptIntegrity,
  type ResumePausedResult,
  type ReviewPause,
  type ReviewQueueFilter,
  type ReviewQueuePage,
  RULE_ACTIONS,
} from '@/types/proctoring-review';

export const PROCTORING_REVIEW_QUERY_KEY = ['proctoring-review'] as const;
export const reviewQueueQueryKey = (filter: ReviewQueueFilter, page: number) =>
  [...PROCTORING_REVIEW_QUERY_KEY, 'queue', filter, page] as const;
export const integrityQueryKey = (attemptId: string) =>
  [...PROCTORING_REVIEW_QUERY_KEY, 'integrity', attemptId] as const;

function score(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError('score');
  return value;
}

function readPause(value: unknown): ReviewPause | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return { since: text(raw.since), reason: nullableText(raw.reason) };
}

const REVIEW_STATUSES = ['NONE', 'FLAGGED'] as const;

export function parseReviewQueue(payload: unknown): ReviewQueuePage {
  return parseEnvelope(payload, 'proctoring review queue', (data) => ({
    items: list(data).map((item) => {
      const raw = record(item);
      return {
        attemptId: text(raw.attemptId),
        examId: text(raw.examId),
        examTitle: text(raw.examTitle),
        studentId: text(raw.studentId),
        studentName: text(raw.studentName),
        status: text(raw.status),
        startedAt: text(raw.startedAt),
        integrityScore: score(raw.integrityScore),
        reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
        flaggedAt: nullableText(raw.flaggedAt),
        paused: readPause(raw.paused),
        appliedActions: count(raw.appliedActions),
      };
    }),
    page: pageMeta(record(record(payload).meta).pagination),
  }));
}

export function parseIntegrity(payload: unknown): AttemptIntegrity {
  return parseEnvelope(payload, 'attempt integrity', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      examTitle: text(raw.examTitle),
      studentName: text(raw.studentName),
      status: text(raw.status),
      integrityScore: score(raw.integrityScore),
      initialScore: score(raw.initialScore),
      reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
      flaggedAt: nullableText(raw.flaggedAt),
      paused: readPause(raw.paused),
      pauseCount: count(raw.pauseCount),
      rulesSource: oneOf(raw.rulesSource, ['TEMPLATE_RULES', 'PROCTORING_POLICY'] as const),
      violationCount: count(raw.violationCount),
      eventCounts: list(raw.eventCounts).map((item) => {
        const entry = record(item);
        return {
          eventType: text(entry.eventType),
          count: count(entry.count),
          weight: score(entry.weight),
          countsAsViolation: bool(entry.countsAsViolation),
        };
      }),
      evaluations: list(raw.evaluations).map((item) => {
        const entry = record(item);
        return {
          id: text(entry.id),
          thresholdId: text(entry.thresholdId),
          metric: text(entry.metric),
          eventType: nullableText(entry.eventType),
          thresholdValue: score(entry.thresholdValue),
          observedValue: score(entry.observedValue),
          action: oneOf(entry.action, RULE_ACTIONS),
          outcome: oneOf(entry.outcome, ['APPLIED', 'SKIPPED'] as const),
          outcomeReason: nullableText(entry.outcomeReason),
          message: nullableText(entry.message),
          scoreAfter: score(entry.scoreAfter),
          evaluatedAt: text(entry.evaluatedAt),
        };
      }),
    };
  });
}

export function parseResumePaused(payload: unknown): ResumePausedResult {
  return parseEnvelope(payload, 'resume paused attempt', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      resumedAt: text(raw.resumedAt),
      expiresAt: text(raw.expiresAt),
      pausedSeconds: count(raw.pausedSeconds),
    };
  });
}

/** Proctoring review calls. Every call throws ApiError; the server scopes and audits them. */
export const proctoringReviewService = {
  async fetchQueue(
    filter: ReviewQueueFilter,
    page: number,
    signal?: AbortSignal,
  ): Promise<ReviewQueuePage> {
    return parseReviewQueue(
      await http.get<unknown>(PROCTORING_REVIEW_ENDPOINTS.queue, {
        params: { status: filter, page: String(page), pageSize: '20' },
        signal,
      }),
    );
  },

  async fetchIntegrity(attemptId: string, signal?: AbortSignal): Promise<AttemptIntegrity> {
    return parseIntegrity(
      await http.get<unknown>(PROCTORING_REVIEW_ENDPOINTS.integrity(attemptId), { signal }),
    );
  },

  async resumePaused(attemptId: string, reason: string): Promise<ResumePausedResult> {
    return parseResumePaused(
      await http.post<unknown>(PROCTORING_REVIEW_ENDPOINTS.resumePaused(attemptId), { reason }),
    );
  },
};
