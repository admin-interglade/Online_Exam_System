import { http } from '@/services/api/api-client';
import { ORGANIZATION_DASHBOARD_ENDPOINTS } from '@/services/endpoints';
import {
  type OrgDashboardFilterId,
  type OrgDashboardFilters,
  type OrgDashboardOverview,
  type OrgExamPerformance,
  type OrgProctoring,
  type OrgRegistrations,
  type OrgSchoolDashboard,
  type OrgSummary,
  type OrgTopSchools,
} from '@/types/organization-dashboard';

import {
  parseOrgExamPerformance,
  parseOrgOverview,
  parseOrgProctoring,
  parseOrgRegistrations,
  parseOrgSchoolDashboard,
  parseOrgSummary,
  parseOrgTopSchools,
} from './organization-dashboard-parsers';

/** Query parameters of one widget request. Never contains an organization id. */
export type OrgWidgetParams = Readonly<Record<string, string | number>>;

/**
 * The parameters a widget sends: only the filters its endpoint accepts (`supported`, from the
 * overview) and only those that are set, so an unchanged filter keeps the same cache key and an
 * unsupported one never causes a 400. Keys are in a fixed order for stable query keys.
 */
export function orgWidgetParams(
  filters: OrgDashboardFilters,
  supported: readonly OrgDashboardFilterId[],
  extra: OrgWidgetParams = {},
): OrgWidgetParams {
  const params: Record<string, string | number> = {};
  if (supported.includes('period') && filters.range) {
    params.from = filters.range.from;
    params.to = filters.range.to;
  }
  for (const key of ['schoolId', 'categoryId', 'examLevelId', 'examId'] as const) {
    const value = filters[key];
    if (supported.includes(key) && value) params[key] = value;
  }
  return { ...params, ...extra };
}

export const ORG_DASHBOARD_QUERY_KEYS = {
  /** Invalidate this to refresh every widget (manual refresh). */
  all: ['organization-dashboard'] as const,
  overview: () => [...ORG_DASHBOARD_QUERY_KEYS.all, 'overview'] as const,
  widget: (widget: string, params: OrgWidgetParams) =>
    [...ORG_DASHBOARD_QUERY_KEYS.all, widget, params] as const,
};

async function get<T>(
  path: string,
  parse: (payload: unknown) => T,
  params: OrgWidgetParams,
  signal?: AbortSignal,
): Promise<T> {
  return parse(await http.get<unknown>(path, { signal, params }));
}

const E = ORGANIZATION_DASHBOARD_ENDPOINTS;

/** Organization Admin dashboard widgets. Each call is independent; every one throws ApiError. */
export const organizationDashboardService = {
  fetchOverview(signal?: AbortSignal): Promise<OrgDashboardOverview> {
    return get(E.overview, parseOrgOverview, {}, signal);
  },
  fetchSummary(params: OrgWidgetParams, signal?: AbortSignal): Promise<OrgSummary> {
    return get(E.summary, parseOrgSummary, params, signal);
  },
  fetchRegistrations(params: OrgWidgetParams, signal?: AbortSignal): Promise<OrgRegistrations> {
    return get(E.registrations, parseOrgRegistrations, params, signal);
  },
  fetchExamPerformance(params: OrgWidgetParams, signal?: AbortSignal): Promise<OrgExamPerformance> {
    return get(E.examPerformance, parseOrgExamPerformance, params, signal);
  },
  fetchTopSchools(params: OrgWidgetParams, signal?: AbortSignal): Promise<OrgTopSchools> {
    return get(E.topSchools, parseOrgTopSchools, params, signal);
  },
  fetchProctoring(params: OrgWidgetParams, signal?: AbortSignal): Promise<OrgProctoring> {
    return get(E.proctoring, parseOrgProctoring, params, signal);
  },
  fetchSchool(
    schoolId: string,
    params: OrgWidgetParams,
    signal?: AbortSignal,
  ): Promise<OrgSchoolDashboard> {
    return get(E.school(schoolId), parseOrgSchoolDashboard, params, signal);
  },
};
