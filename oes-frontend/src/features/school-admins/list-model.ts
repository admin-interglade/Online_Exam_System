import {
  type SchoolAdminListQuery,
  type SchoolAdminSortField,
  type SchoolAdminStatus,
} from '@/types/school-admins';

/** The list keeps search, filters, sort and page in the URL (survives navigation and reloads). */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly SchoolAdminSortField[] = ['name', 'email', 'updatedAt', 'createdAt'];
const STATUSES: readonly SchoolAdminStatus[] = ['ACTIVE', 'DEACTIVATED'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_QUERY: SchoolAdminListQuery = {
  q: '',
  schoolId: null,
  status: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'name', direction: 'asc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function readQuery(params: URLSearchParams): SchoolAdminListQuery {
  const status = params.get('status');
  const schoolId = params.get('schoolId');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    schoolId: schoolId && UUID.test(schoolId) ? schoolId : null,
    status: STATUSES.includes(status as SchoolAdminStatus) ? (status as SchoolAdminStatus) : null,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as SchoolAdminSortField)
      ? {
          field: field as SchoolAdminSortField,
          direction: rawSort.startsWith('-') ? 'desc' : 'asc',
        }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: SchoolAdminListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.schoolId) params.set('schoolId', query.schoolId);
  if (query.status) params.set('status', query.status);
  if (query.sort.field !== 'name' || query.sort.direction !== 'asc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: SchoolAdminListQuery): boolean {
  return query.q.trim() !== '' || query.schoolId !== null || query.status !== null;
}

export function toSortField(columnId: string): SchoolAdminSortField {
  return SORT_FIELDS.includes(columnId as SchoolAdminSortField)
    ? (columnId as SchoolAdminSortField)
    : 'name';
}
