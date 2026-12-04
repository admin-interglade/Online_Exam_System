import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { type ReportingPeriod } from '@/types/admin-dashboard';
import { type OrgDashboardFilters } from '@/types/organization-dashboard';

import { readRange } from '../portal-admin/use-dashboard-range';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_KEYS = ['schoolId', 'categoryId', 'examLevelId', 'examId'] as const;
type IdKey = (typeof ID_KEYS)[number];

export const ORG_DASHBOARD_PATH = '/app/organization-admin';

export const NO_ORG_FILTERS: OrgDashboardFilters = {
  range: null,
  schoolId: null,
  categoryId: null,
  examLevelId: null,
  examId: null,
};

function readId(params: URLSearchParams, key: IdKey): string | null {
  const value = params.get(key);
  return value && UUID.test(value) ? value : null;
}

/** Reads the filters from the URL; malformed values are ignored (treated as "not filtered"). */
export function readOrgFilters(params: URLSearchParams): OrgDashboardFilters {
  return {
    range: readRange(params),
    schoolId: readId(params, 'schoolId'),
    categoryId: readId(params, 'categoryId'),
    examLevelId: readId(params, 'examLevelId'),
    examId: readId(params, 'examId'),
  };
}

export function countActiveOrgFilters(filters: OrgDashboardFilters): number {
  return [filters.range, ...ID_KEYS.map((key) => filters[key])].filter((value) => value !== null)
    .length;
}

/** The filters as a query string (`?from&to&…`, set ones only), or `''`. */
export function orgFilterSearch(
  filters: OrgDashboardFilters,
  options: { withSchool?: boolean } = {},
): string {
  const params = new URLSearchParams();
  if (filters.range) {
    params.set('from', filters.range.from);
    params.set('to', filters.range.to);
  }
  for (const key of ID_KEYS) {
    if (key === 'schoolId' && options.withSchool === false) continue;
    const value = filters[key];
    if (value) params.set(key, value);
  }
  const search = params.toString();
  return search ? `?${search}` : '';
}

/**
 * The school drill-down, keeping the period, category, level and exam filters. The school is
 * the page's own (in the path), so the school filter is not repeated.
 */
export function schoolDashboardPath(schoolId: string, filters: OrgDashboardFilters): string {
  return `${ORG_DASHBOARD_PATH}/schools/${encodeURIComponent(schoolId)}${orgFilterSearch(filters, {
    withSchool: false,
  })}`;
}

/** Back to the organization dashboard with the same filters. */
export function orgDashboardPath(filters: OrgDashboardFilters): string {
  return `${ORG_DASHBOARD_PATH}${orgFilterSearch(filters)}`;
}

/**
 * The dashboard filters live in the URL, so a reload, the back button, a shared link or a
 * drill-down keeps them. The backend validates them again (ids must belong to the
 * organization). An organization id is never part of them: the backend takes it from the session.
 */
export function useOrgDashboardFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readOrgFilters(params), [params]);

  const update = useCallback(
    (next: Partial<OrgDashboardFilters>) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          const set = (key: string, value: string | null | undefined) => {
            if (value === null || value === undefined || value === '') updated.delete(key);
            else updated.set(key, value);
          };
          if ('range' in next) {
            const range: ReportingPeriod | null = next.range ?? null;
            set('from', range?.from);
            set('to', range?.to);
          }
          for (const key of ID_KEYS) if (key in next) set(key, next[key]);
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const reset = useCallback(() => update(NO_ORG_FILTERS), [update]);

  return { filters, update, reset };
}
