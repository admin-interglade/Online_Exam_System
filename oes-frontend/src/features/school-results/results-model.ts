import {
  QUALIFICATION_STATUSES,
  type QualificationStatus,
  RESULT_SORT_FIELDS,
  RESULT_STATUSES,
  type ResultSortField,
  type ResultStatus,
  type SchoolResultsFilters,
  type SortSpec,
} from '@/types/school-results';

/*
 * The School Results and Reports screen keeps its state in the URL, so a reload, the back button
 * or a shared link shows the same view:
 *   ?view=results|sections|qualified|exports
 *   &examId&examLevelId&grade&from&to&resultStatus&qualificationStatus   (shared by every view)
 *   &page&pageSize&sort                                                 (the current list)
 * Malformed values are ignored (treated as "not filtered"); the backend validates again. A school
 * id is never part of it: the backend takes the school from the session.
 */

export const VIEWS = ['results', 'sections', 'qualified', 'exports'] as const;
export type ResultsView = (typeof VIEWS)[number];

export const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

export const DEFAULT_SORT: SortSpec[] = [
  { field: 'examDate', direction: 'desc' },
  { field: 'studentName', direction: 'asc' },
];

export const NO_FILTERS: SchoolResultsFilters = {
  examId: null,
  examLevelId: null,
  grade: null,
  from: null,
  to: null,
  resultStatus: null,
  qualificationStatus: null,
};

export interface ResultsState {
  view: ResultsView;
  filters: SchoolResultsFilters;
  page: number;
  pageSize: number;
  sort: SortSpec[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const id = (value: string | null) => (value && UUID.test(value) ? value : null);
const oneOf = <T extends string>(value: string | null, allowed: readonly T[]): T | null =>
  value !== null && allowed.includes(value as T) ? (value as T) : null;

function readGrade(value: string | null): number | null {
  const grade = Number(value);
  return value !== null && Number.isInteger(grade) && grade >= 1 && grade <= 12 ? grade : null;
}

function readPositive(value: string | null, fallback: number, max = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= max ? number : fallback;
}

/** "-score,studentName" → sort fields; anything not allowlisted falls back to the default. */
export function readSort(value: string | null): SortSpec[] {
  if (!value) return DEFAULT_SORT;
  const parts = value.split(',').map((part) => part.trim());
  const sort: SortSpec[] = [];
  for (const part of parts) {
    const field = part.replace(/^-/, '');
    if (!RESULT_SORT_FIELDS.includes(field as ResultSortField)) return DEFAULT_SORT;
    sort.push({
      field: field as ResultSortField,
      direction: part.startsWith('-') ? 'desc' : 'asc',
    });
  }
  return sort.length > 0 ? sort : DEFAULT_SORT;
}

export function readFilters(params: URLSearchParams): SchoolResultsFilters {
  const from = params.get('from');
  const to = params.get('to');
  const rangeValid = from !== null && to !== null && DAY.test(from) && DAY.test(to) && from <= to;
  return {
    examId: id(params.get('examId')),
    examLevelId: id(params.get('examLevelId')),
    grade: readGrade(params.get('grade')),
    from: rangeValid ? from : null,
    to: rangeValid ? to : null,
    resultStatus: oneOf<ResultStatus>(params.get('resultStatus'), RESULT_STATUSES),
    qualificationStatus: oneOf<QualificationStatus>(
      params.get('qualificationStatus'),
      QUALIFICATION_STATUSES,
    ),
  };
}

export function readState(params: URLSearchParams): ResultsState {
  return {
    view: oneOf(params.get('view'), VIEWS) ?? 'results',
    filters: readFilters(params),
    page: readPositive(params.get('page'), 1),
    pageSize: PAGE_SIZE_OPTIONS.includes(
      Number(params.get('pageSize')) as (typeof PAGE_SIZE_OPTIONS)[number],
    )
      ? Number(params.get('pageSize'))
      : DEFAULT_PAGE_SIZE,
    sort: readSort(params.get('sort')),
  };
}

const sortText = (sort: readonly SortSpec[]) =>
  sort.map(({ field, direction }) => `${direction === 'desc' ? '-' : ''}${field}`).join(',');

/** The URL query for a state; defaults are left out so links stay short. */
export function writeState(state: ResultsState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.view !== 'results') params.set('view', state.view);
  const { filters } = state;
  const set = (key: string, value: string | number | null) => {
    if (value !== null) params.set(key, String(value));
  };
  set('examId', filters.examId);
  set('examLevelId', filters.examLevelId);
  set('grade', filters.grade);
  if (filters.from && filters.to) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  set('resultStatus', filters.resultStatus);
  set('qualificationStatus', filters.qualificationStatus);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(state.pageSize));
  const sort = sortText(state.sort);
  if (sort !== sortText(DEFAULT_SORT)) params.set('sort', sort);
  return params;
}

export function countActiveFilters(filters: SchoolResultsFilters): number {
  return [
    filters.examId,
    filters.examLevelId,
    filters.grade,
    filters.from,
    filters.resultStatus,
    filters.qualificationStatus,
  ].filter((value) => value !== null).length;
}

/** A filter draft's problems, or null when it can be applied. */
export function validateDraft(filters: SchoolResultsFilters): string | null {
  if ((filters.from === null) !== (filters.to === null)) {
    return 'Choose both a start and an end date, or neither.';
  }
  if (filters.from && filters.to && filters.to < filters.from) {
    return 'The end date must not be before the start date.';
  }
  return null;
}
