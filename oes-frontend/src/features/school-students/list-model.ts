import {
  ACTIVATION_STATUSES,
  type ActivationStatus,
  CONSENT_STATUSES,
  type ConsentStatus,
  SCHOOL_STUDENT_STATUSES,
  type SchoolStudentFilters,
  type SchoolStudentListQuery,
  type SchoolStudentSortField,
  type SchoolStudentStatus,
} from '@/types/school-students';

/**
 * The list keeps filters, sort and page in the URL. The School Admin dashboard's drill-down names
 * (`categoryId`, `categoryStatus`, `accountStatus`) are read too. A school id is never read.
 */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly SchoolStudentSortField[] = ['name', 'grade', 'registeredAt'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EMPTY_FILTERS: SchoolStudentFilters = {
  q: '',
  grade: null,
  category: null,
  status: null,
  activation: null,
  consent: null,
};

export const DEFAULT_QUERY: SchoolStudentListQuery = {
  ...EMPTY_FILTERS,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'registeredAt', direction: 'desc' },
};

const positiveInt = (value: string | null, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

function member<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export function readQuery(params: URLSearchParams): SchoolStudentListQuery {
  const grade = Number(params.get('grade'));
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort');
  const field = (rawSort ?? '').replace(/^-/, '');
  const rawCategory = params.get('category') ?? params.get('categoryId');
  const category =
    rawCategory === 'PENDING_REVIEW' || params.get('categoryStatus') === 'PENDING_REVIEW'
      ? 'PENDING_REVIEW'
      : rawCategory && UUID.test(rawCategory)
        ? rawCategory
        : null;
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    grade: Number.isInteger(grade) && grade >= 1 && grade <= 12 ? grade : null,
    category,
    status: member<SchoolStudentStatus>(
      params.get('status') ?? params.get('accountStatus'),
      SCHOOL_STUDENT_STATUSES,
    ),
    activation: member<ActivationStatus>(params.get('activation'), ACTIVATION_STATUSES),
    consent: member<ConsentStatus>(params.get('consent'), CONSENT_STATUSES),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort:
      rawSort && SORT_FIELDS.includes(field as SchoolStudentSortField)
        ? {
            field: field as SchoolStudentSortField,
            direction: rawSort.startsWith('-') ? 'desc' : 'asc',
          }
        : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: SchoolStudentListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.grade !== null) params.set('grade', String(query.grade));
  if (query.category) params.set('category', query.category);
  if (query.status) params.set('status', query.status);
  if (query.activation) params.set('activation', query.activation);
  if (query.consent) params.set('consent', query.consent);
  const { sort } = query;
  if (sort.field !== DEFAULT_QUERY.sort.field || sort.direction !== DEFAULT_QUERY.sort.direction) {
    params.set('sort', `${sort.direction === 'desc' ? '-' : ''}${sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function filtersOf(query: SchoolStudentListQuery): SchoolStudentFilters {
  const { q, grade, category, status, activation, consent } = query;
  return { q, grade, category, status, activation, consent };
}

export function activeFilterCount(filters: SchoolStudentFilters): number {
  return (Object.keys(EMPTY_FILTERS) as (keyof SchoolStudentFilters)[]).filter((key) => {
    const value = filters[key];
    return typeof value === 'string' ? value.trim() !== '' : value !== null;
  }).length;
}

export function toSortField(columnId: string): SchoolStudentSortField {
  return SORT_FIELDS.includes(columnId as SchoolStudentSortField)
    ? (columnId as SchoolStudentSortField)
    : 'registeredAt';
}
