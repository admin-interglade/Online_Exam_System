import {
  type StudentFilters,
  type StudentListQuery,
  type StudentSortField,
  type StudentStatus,
} from '@/types/students';

/** The list keeps filters, sort and page in the URL. Dashboard links use the same names. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly StudentSortField[] = ['name', 'email', 'grade', 'registeredAt'];
const STATUSES: readonly StudentStatus[] = ['ACTIVE', 'PENDING_PAYMENT', 'DEACTIVATED', 'MERGED'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EMPTY_FILTERS: StudentFilters = {
  name: '',
  email: '',
  mobile: '',
  schoolId: null,
  category: null,
  grade: null,
  status: null,
};

export const DEFAULT_QUERY: StudentListQuery = {
  ...EMPTY_FILTERS,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'registeredAt', direction: 'desc' },
};

const positiveInt = (value: string | null, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};
const uuidOrNull = (value: string | null) => (value && UUID.test(value) ? value : null);

export function readQuery(params: URLSearchParams): StudentListQuery {
  const status = params.get('status');
  const grade = Number(params.get('grade'));
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort');
  const field = (rawSort ?? '').replace(/^-/, '');
  // `categoryId` / `categoryStatus` are the dashboard's drill-down names.
  const category =
    params.get('category') === 'PENDING_REVIEW' || params.get('categoryStatus') === 'PENDING_REVIEW'
      ? 'PENDING_REVIEW'
      : uuidOrNull(params.get('category') ?? params.get('categoryId'));
  return {
    name: (params.get('name') ?? '').slice(0, 100),
    email: (params.get('email') ?? '').slice(0, 254),
    mobile: (params.get('mobile') ?? '').slice(0, 20),
    schoolId: uuidOrNull(params.get('schoolId')),
    category,
    grade: Number.isInteger(grade) && grade >= 1 && grade <= 12 ? grade : null,
    status: STATUSES.includes(status as StudentStatus) ? (status as StudentStatus) : null,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort:
      rawSort && SORT_FIELDS.includes(field as StudentSortField)
        ? { field: field as StudentSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
        : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: StudentListQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of ['name', 'email', 'mobile'] as const) {
    if (query[key].trim() !== '') params.set(key, query[key]);
  }
  if (query.schoolId) params.set('schoolId', query.schoolId);
  if (query.category) params.set('category', query.category);
  if (query.grade !== null) params.set('grade', String(query.grade));
  if (query.status) params.set('status', query.status);
  const { sort } = query;
  if (sort.field !== DEFAULT_QUERY.sort.field || sort.direction !== DEFAULT_QUERY.sort.direction) {
    params.set('sort', `${sort.direction === 'desc' ? '-' : ''}${sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function filtersOf(query: StudentListQuery): StudentFilters {
  const { name, email, mobile, schoolId, category, grade, status } = query;
  return { name, email, mobile, schoolId, category, grade, status };
}

export function activeFilterCount(filters: StudentFilters): number {
  return (Object.keys(EMPTY_FILTERS) as (keyof StudentFilters)[]).filter((key) => {
    const value = filters[key];
    return typeof value === 'string' ? value.trim() !== '' : value !== null;
  }).length;
}

export function toSortField(columnId: string): StudentSortField {
  return SORT_FIELDS.includes(columnId as StudentSortField)
    ? (columnId as StudentSortField)
    : 'name';
}
