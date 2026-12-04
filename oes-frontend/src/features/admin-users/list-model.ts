import {
  type AdminRole,
  type AdminSortField,
  type AdminStatus,
  type AdminUserListQuery,
} from '@/types/admin-users';

/** The list keeps search, filters, sort and page in the URL (survives navigation and reloads). */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly AdminSortField[] = ['name', 'email', 'role', 'createdAt', 'updatedAt'];
const ROLES: readonly AdminRole[] = ['PORTAL_ADMIN', 'ORGANIZATION_ADMIN'];
const STATUSES: readonly AdminStatus[] = ['ACTIVE', 'INVITATION_PENDING', 'INACTIVE'];

export const DEFAULT_QUERY: AdminUserListQuery = {
  q: '',
  role: null,
  status: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'name', direction: 'asc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): AdminUserListQuery {
  const role = params.get('role');
  const status = params.get('status');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    role: ROLES.includes(role as AdminRole) ? (role as AdminRole) : null,
    status: STATUSES.includes(status as AdminStatus) ? (status as AdminStatus) : null,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as AdminSortField)
      ? { field: field as AdminSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: AdminUserListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.role) params.set('role', query.role);
  if (query.status) params.set('status', query.status);
  if (query.sort.field !== 'name' || query.sort.direction !== 'asc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: AdminUserListQuery): boolean {
  return query.q.trim() !== '' || query.role !== null || query.status !== null;
}

export function toSortField(columnId: string): AdminSortField {
  return SORT_FIELDS.includes(columnId as AdminSortField) ? (columnId as AdminSortField) : 'name';
}
