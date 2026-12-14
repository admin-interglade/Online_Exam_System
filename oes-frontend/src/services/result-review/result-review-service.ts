import { http } from '@/services/api/api-client';
import { RESULT_REVIEW_ENDPOINTS as API } from '@/services/endpoints';
import {
  type AttemptReview,
  type Publication,
  type PublicationReadiness,
  type PublicationRequest,
  type PublicationScope,
  type PublicationStatusView,
  type ReviewDecisionInput,
  type ReviewDecisionResult,
  type ReviewList,
  type ReviewListQuery,
  type ReviewOptions,
  type ReviewSummary,
} from '@/types/result-review';

import {
  parseAttemptReview,
  parseDecisionResult,
  parsePublication,
  parsePublicationStatus,
  parseReadiness,
  parseReviewList,
  parseReviewOptions,
  parseReviewSummary,
} from './result-review-parsers';

export const RESULT_REVIEW_QUERY_KEY = ['admin', 'result-review'] as const;

export const reviewSummaryQueryKey = (examId: string) =>
  [...RESULT_REVIEW_QUERY_KEY, examId, 'summary'] as const;
export const reviewListQueryKey = (examId: string, query: ReviewListQuery) =>
  [...RESULT_REVIEW_QUERY_KEY, examId, 'list', query] as const;
export const reviewOptionsQueryKey = (examId: string) =>
  [...RESULT_REVIEW_QUERY_KEY, examId, 'options'] as const;
export const readinessQueryKey = (
  examId: string,
  scope: PublicationScope,
  categoryIds: readonly string[],
) => [...RESULT_REVIEW_QUERY_KEY, examId, 'readiness', { scope, categoryIds }] as const;
export const publicationStatusQueryKey = (examId: string) =>
  [...RESULT_REVIEW_QUERY_KEY, examId, 'publication-status'] as const;
export const attemptReviewQueryKey = (attemptId: string) =>
  [...RESULT_REVIEW_QUERY_KEY, 'attempt', attemptId] as const;

/** Query parameters of the review list: empty filters are left out. */
export function reviewListParams(query: ReviewListQuery): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, pageSize: query.pageSize };
  if (query.status) params.status = query.status;
  if (query.categoryId) params.categoryId = query.categoryId;
  if (query.schoolId) params.schoolId = query.schoolId;
  if (query.flagged) params.flagged = query.flagged;
  if (query.severity) params.severity = query.severity;
  if (query.qualificationStatus) params.qualificationStatus = query.qualificationStatus;
  if (query.minPercentage !== null) params.minPercentage = query.minPercentage;
  if (query.maxPercentage !== null) params.maxPercentage = query.maxPercentage;
  const search = query.search.trim();
  if (search) params.search = search;
  return params;
}

/** Body of a publish or schedule request: categories only for scope CATEGORY. */
function publicationBody(request: PublicationRequest) {
  return {
    scope: request.scope,
    ...(request.scope === 'CATEGORY' ? { categoryIds: [...request.categoryIds] } : {}),
  };
}

/** Result review and publication calls. Every call throws ApiError. */
export const resultReviewService = {
  async summary(examId: string, signal?: AbortSignal): Promise<ReviewSummary> {
    return parseReviewSummary(await http.get<unknown>(API.summary(examId), { signal }));
  },

  async list(examId: string, query: ReviewListQuery, signal?: AbortSignal): Promise<ReviewList> {
    return parseReviewList(
      await http.get<unknown>(API.list(examId), { signal, params: reviewListParams(query) }),
    );
  },

  async options(examId: string, signal?: AbortSignal): Promise<ReviewOptions> {
    return parseReviewOptions(await http.get<unknown>(API.options(examId), { signal }));
  },

  async attempt(attemptId: string, signal?: AbortSignal): Promise<AttemptReview> {
    return parseAttemptReview(await http.get<unknown>(API.attempt(attemptId), { signal }));
  },

  async decide(attemptId: string, input: ReviewDecisionInput): Promise<ReviewDecisionResult> {
    const reason = input.reason.trim();
    return parseDecisionResult(
      await http.post<unknown>(API.decide(attemptId), {
        decision: input.decision,
        ...(reason ? { reason } : {}),
      }),
    );
  },

  async readiness(
    examId: string,
    scope: PublicationScope,
    categoryIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<PublicationReadiness> {
    const params: Record<string, string> = { scope };
    if (scope === 'CATEGORY' && categoryIds.length) params.categoryIds = categoryIds.join(',');
    return parseReadiness(await http.get<unknown>(API.readiness(examId), { signal, params }));
  },

  /** Publishes now, or schedules when `publishAt` is set. */
  async publish(examId: string, request: PublicationRequest): Promise<Publication> {
    if (request.publishAt) {
      return parsePublication(
        await http.post<unknown>(API.schedule(examId), {
          ...publicationBody(request),
          publishAt: request.publishAt,
        }),
      );
    }
    return parsePublication(
      await http.post<unknown>(API.publish(examId), {
        ...publicationBody(request),
        publishAt: null,
      }),
    );
  },

  async cancelSchedule(examId: string): Promise<Publication> {
    return parsePublication(await http.delete<unknown>(API.schedule(examId)));
  },

  async publicationStatus(examId: string, signal?: AbortSignal): Promise<PublicationStatusView> {
    return parsePublicationStatus(
      await http.get<unknown>(API.publicationStatus(examId), { signal }),
    );
  },
};
