import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolListQuery, type SchoolSortField, type SchoolStatus } from '@/types/schools';

/**
 * The school list keeps its search, filters, sort and page in the URL, so they survive
 * navigating to a school and back, reloads and shared links. Unknown or invalid values fall
 * back to the defaults instead of breaking the page.
 */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly SchoolSortField[] = ['name', 'code', 'city', 'state', 'createdAt'];
const STATUSES: readonly SchoolStatus[] = ['ACTIVE', 'DEACTIVATED'];

export const DEFAULT_LIST_QUERY: SchoolListQuery = {
  q: '',
  status: null,
  board: null,
  state: null,
  city: '',
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'name', direction: 'asc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function readListQuery(params: URLSearchParams): SchoolListQuery {
  const status = params.get('status');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    status: STATUSES.includes(status as SchoolStatus) ? (status as SchoolStatus) : null,
    board: params.get('board') || null,
    state: params.get('state') || null,
    city: (params.get('city') ?? '').slice(0, 100),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as SchoolSortField)
      ? { field: field as SchoolSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_LIST_QUERY.sort,
  };
}

/** Only non-default values go into the URL. */
export function writeListQuery(query: SchoolListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.status) params.set('status', query.status);
  if (query.board) params.set('board', query.board);
  if (query.state) params.set('state', query.state);
  if (query.city.trim() !== '') params.set('city', query.city);
  const { sort } = query;
  if (sort.field !== DEFAULT_LIST_QUERY.sort.field || sort.direction !== 'asc') {
    params.set('sort', `${sort.direction === 'desc' ? '-' : ''}${sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: SchoolListQuery): boolean {
  return (
    query.q.trim() !== '' ||
    query.status !== null ||
    query.board !== null ||
    query.state !== null ||
    query.city.trim() !== ''
  );
}

export function exportFailureMessage(error: unknown, maxRows: number | null): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'validation') {
    return maxRows
      ? `Too many schools to export at once (the limit is ${maxRows.toLocaleString('en-IN')}). Narrow the filters and try again.`
      : 'Too many schools to export at once. Narrow the filters and try again.';
  }
  if (apiError.kind === 'forbidden') return 'You do not have permission to export schools.';
  return `The export could not be created. ${apiError.userMessage}`;
}

/** Saves a Blob as a file through a temporary link. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
