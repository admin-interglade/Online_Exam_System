import { http } from '@/services/api/api-client';
import { SCHOOL_ADMIN_DASHBOARD_ENDPOINTS } from '@/services/endpoints';
import {
  type SchoolDashboardFilterId,
  type SchoolDashboardFilters,
  type SchoolDashboardOverview,
  type SchoolExamsSummary,
  type SchoolPaymentsSummary,
  type SchoolPerformanceSummary,
  type SchoolRanking,
  type SchoolStudentsSummary,
  type SchoolTopPerformers,
} from '@/types/school-admin-dashboard';

import {
  parseSchoolExams,
  parseSchoolOverview,
  parseSchoolPayments,
  parseSchoolPerformance,
  parseSchoolRanking,
  parseSchoolStudents,
  parseSchoolTopPerformers,
} from './school-admin-dashboard-parsers';

/** Query parameters of one widget request. Never contains a school id. */
export type WidgetParams = Readonly<Record<string, string | number>>;

/**
 * The parameters a widget sends: only the filters its endpoint accepts (`supported`, from the
 * overview) and only those that are set, so an unchanged filter keeps the same cache key and an
 * unsupported one never causes a 400. Keys are in a fixed order for stable query keys.
 */
export function widgetParams(
  filters: SchoolDashboardFilters,
  supported: readonly SchoolDashboardFilterId[],
  extra: WidgetParams = {},
): WidgetParams {
  const params: Record<string, string | number> = {};
  if (supported.includes('period') && filters.range) {
    params.from = filters.range.from;
    params.to = filters.range.to;
  }
  if (supported.includes('grade') && filters.grade !== null) params.grade = filters.grade;
  if (supported.includes('categoryId') && filters.categoryId) {
    params.categoryId = filters.categoryId;
  }
  if (supported.includes('examLevelId') && filters.examLevelId) {
    params.examLevelId = filters.examLevelId;
  }
  if (supported.includes('examId') && filters.examId) params.examId = filters.examId;
  return { ...params, ...extra };
}

export const SCHOOL_DASHBOARD_QUERY_KEYS = {
  /** Invalidate this to refresh every widget (manual refresh). */
  all: ['school-admin-dashboard'] as const,
  overview: () => [...SCHOOL_DASHBOARD_QUERY_KEYS.all, 'overview'] as const,
  widget: (widget: string, params: WidgetParams) =>
    [...SCHOOL_DASHBOARD_QUERY_KEYS.all, widget, params] as const,
};

async function get<T>(
  path: string,
  parse: (payload: unknown) => T,
  params: WidgetParams,
  signal?: AbortSignal,
): Promise<T> {
  return parse(await http.get<unknown>(path, { signal, params }));
}

/** School Admin dashboard widgets. Each call is independent; every one throws ApiError. */
export const schoolAdminDashboardService = {
  fetchOverview(signal?: AbortSignal): Promise<SchoolDashboardOverview> {
    return get(SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.overview, parseSchoolOverview, {}, signal);
  },
  fetchStudents(params: WidgetParams, signal?: AbortSignal): Promise<SchoolStudentsSummary> {
    return get(SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.students, parseSchoolStudents, params, signal);
  },
  fetchPayments(params: WidgetParams, signal?: AbortSignal): Promise<SchoolPaymentsSummary> {
    return get(SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.payments, parseSchoolPayments, params, signal);
  },
  fetchExams(params: WidgetParams, signal?: AbortSignal): Promise<SchoolExamsSummary> {
    return get(SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.exams, parseSchoolExams, params, signal);
  },
  fetchPerformance(params: WidgetParams, signal?: AbortSignal): Promise<SchoolPerformanceSummary> {
    return get(
      SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.performance,
      parseSchoolPerformance,
      params,
      signal,
    );
  },
  fetchTopPerformers(params: WidgetParams, signal?: AbortSignal): Promise<SchoolTopPerformers> {
    return get(
      SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.topPerformers,
      parseSchoolTopPerformers,
      params,
      signal,
    );
  },
  fetchRanking(params: WidgetParams, signal?: AbortSignal): Promise<SchoolRanking> {
    return get(SCHOOL_ADMIN_DASHBOARD_ENDPOINTS.ranking, parseSchoolRanking, params, signal);
  },
};
