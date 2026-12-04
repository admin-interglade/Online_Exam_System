import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { type ReportingPeriod } from '@/types/admin-dashboard';
import { type SchoolDashboardFilters } from '@/types/school-admin-dashboard';

import { readRange } from '../portal-admin/use-dashboard-range';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_KEYS = ['categoryId', 'examLevelId', 'examId'] as const;
type IdKey = (typeof ID_KEYS)[number];

export const NO_FILTERS: SchoolDashboardFilters = {
  range: null,
  grade: null,
  categoryId: null,
  examLevelId: null,
  examId: null,
};

function readId(params: URLSearchParams, key: IdKey): string | null {
  const value = params.get(key);
  return value && UUID.test(value) ? value : null;
}

function readGrade(params: URLSearchParams): number | null {
  const value = Number(params.get('grade'));
  return Number.isInteger(value) && value >= 1 && value <= 12 ? value : null;
}

/** Reads the filters from the URL; malformed values are ignored (treated as "not filtered"). */
export function readFilters(params: URLSearchParams): SchoolDashboardFilters {
  return {
    range: readRange(params),
    grade: readGrade(params),
    categoryId: readId(params, 'categoryId'),
    examLevelId: readId(params, 'examLevelId'),
    examId: readId(params, 'examId'),
  };
}

export function countActiveFilters(filters: SchoolDashboardFilters): number {
  return [filters.range, filters.grade, ...ID_KEYS.map((key) => filters[key])].filter(
    (value) => value !== null,
  ).length;
}

/**
 * The dashboard filters live in the URL (`?from&to&grade&categoryId&examLevelId&examId`), so a
 * reload, the back button or a shared link keeps them. The backend validates them again. A
 * school id is never part of them: the backend takes the school from the session.
 */
export function useSchoolDashboardFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);

  const update = useCallback(
    (next: Partial<SchoolDashboardFilters>) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          const set = (key: string, value: string | number | null | undefined) => {
            if (value === null || value === undefined || value === '') updated.delete(key);
            else updated.set(key, String(value));
          };
          if ('range' in next) {
            const range: ReportingPeriod | null = next.range ?? null;
            set('from', range?.from);
            set('to', range?.to);
          }
          if ('grade' in next) set('grade', next.grade);
          for (const key of ID_KEYS) if (key in next) set(key, next[key]);
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const reset = useCallback(() => update(NO_FILTERS), [update]);

  return { filters, update, reset };
}
