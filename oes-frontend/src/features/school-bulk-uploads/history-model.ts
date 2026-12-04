import {
  UPLOAD_STATUSES,
  type UploadHistoryFilters,
  type UploadHistoryQuery,
  type UploadStatus,
} from '@/types/school-bulk-uploads';

/** Upload history keeps its filters and page in the URL. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
const DEFAULT_PAGE_SIZE = 20;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const EMPTY_HISTORY_FILTERS: UploadHistoryFilters = {
  from: null,
  to: null,
  status: null,
  q: '',
};

const positiveInt = (value: string | null, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};
const day = (value: string | null) => (value && DAY.test(value) ? value : null);

export function readHistoryQuery(params: URLSearchParams): UploadHistoryQuery {
  const status = params.get('status');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  let from = day(params.get('from'));
  let to = day(params.get('to'));
  if (from && to && from > to) [from, to] = [to, from];
  return {
    from,
    to,
    status: UPLOAD_STATUSES.includes(status as UploadStatus) ? (status as UploadStatus) : null,
    q: (params.get('q') ?? '').slice(0, 100),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
  };
}

export function writeHistoryQuery(query: UploadHistoryQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.status) params.set('status', query.status);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function historyFiltersOf(query: UploadHistoryQuery): UploadHistoryFilters {
  const { from, to, status, q } = query;
  return { from, to, status, q };
}

/** A date range is only applied when both ends are set. */
export function rangeIssue(filters: UploadHistoryFilters): string | undefined {
  if ((filters.from === null) !== (filters.to === null))
    return 'Choose both a start and an end date.';
  if (filters.from && filters.to && filters.from > filters.to) {
    return 'The start date must be on or before the end date.';
  }
  return undefined;
}
