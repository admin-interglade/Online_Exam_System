import {
  type BroadcastChannel,
  type BroadcastListQuery,
  type BroadcastSortField,
  type BroadcastStatus,
  type TargetType,
} from '@/types/broadcasts';

/** The list keeps search, filters, sort and page in the URL, so "back" restores them. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
export const SEARCH_LIMIT = 100;
const SORT_FIELDS: readonly BroadcastSortField[] = ['createdAt', 'scheduledAt', 'title'];
export const STATUSES: readonly BroadcastStatus[] = [
  'SCHEDULED',
  'PROCESSING',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
];
export const CHANNELS: readonly BroadcastChannel[] = ['EMAIL', 'SMS', 'IN_APP'];
export const TARGET_TYPES: readonly TargetType[] = [
  'ALL',
  'SCHOOL',
  'CATEGORY',
  'LEVEL',
  'COMBINATION',
];
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_QUERY: BroadcastListQuery = {
  q: '',
  status: null,
  channel: null,
  targetType: null,
  from: null,
  to: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'createdAt', direction: 'desc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function pageSizeFrom(value: string | null): number {
  const pageSize = positiveInt(value, DEFAULT_PAGE_SIZE);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE;
}

function day(value: string | null): string | null {
  if (value === null || !DAY_PATTERN.test(value)) return null;
  return Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? null : value;
}

function member<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

/**
 * Unknown or malformed parameters fall back to defaults instead of reaching the API. `status=ALL`
 * (the requirement's default) is the same as no status filter.
 */
export function readQuery(params: URLSearchParams): BroadcastListQuery {
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  const from = day(params.get('from'));
  const to = day(params.get('to'));
  return {
    q: (params.get('q') ?? '').slice(0, SEARCH_LIMIT),
    status: member(params.get('status'), STATUSES),
    channel: member(params.get('channel'), CHANNELS),
    targetType: member(params.get('targetType'), TARGET_TYPES),
    from,
    to: from !== null && to !== null && to < from ? null : to,
    page: positiveInt(params.get('page'), 1),
    pageSize: pageSizeFrom(params.get('pageSize')),
    sort: SORT_FIELDS.includes(field as BroadcastSortField)
      ? { field: field as BroadcastSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: BroadcastListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.status) params.set('status', query.status);
  if (query.channel) params.set('channel', query.channel);
  if (query.targetType) params.set('targetType', query.targetType);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.sort.field !== 'createdAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: BroadcastListQuery): boolean {
  return (
    query.q.trim() !== '' ||
    query.status !== null ||
    query.channel !== null ||
    query.targetType !== null ||
    query.from !== null ||
    query.to !== null
  );
}

export function toSortField(columnId: string): BroadcastSortField {
  return SORT_FIELDS.includes(columnId as BroadcastSortField)
    ? (columnId as BroadcastSortField)
    : 'createdAt';
}
