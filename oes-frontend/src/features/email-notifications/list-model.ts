import {
  type DeliveryStatus,
  type EmailNotificationListQuery,
  type NotificationSortField,
} from '@/types/email';

/** The history keeps search, filters, sort and page in the URL, so "back" restores them. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly NotificationSortField[] = ['createdAt', 'sentAt'];
export const STATUSES: readonly DeliveryStatus[] = [
  'QUEUED',
  'PROCESSING',
  'SENT',
  'DELIVERED',
  'BOUNCED',
  'FAILED',
  'CANCELLED',
];
const CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,49}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_QUERY: EmailNotificationListQuery = {
  q: '',
  eventType: null,
  recipient: '',
  status: null,
  from: null,
  to: null,
  referenceModule: '',
  referenceId: '',
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'createdAt', direction: 'desc' },
};

/** The free-text filters: typed locally, applied after a pause. */
export const TEXT_FILTERS = ['q', 'recipient', 'referenceModule', 'referenceId'] as const;
export type TextFilter = (typeof TEXT_FILTERS)[number];
export const TEXT_LIMITS: Readonly<Record<TextFilter, number>> = {
  q: 100,
  recipient: 254,
  referenceModule: 50,
  referenceId: 100,
};

export function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function pageSizeFrom(value: string | null): number {
  const pageSize = positiveInt(value, DEFAULT_PAGE_SIZE);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE;
}

function day(value: string | null): string | null {
  if (value === null || !DAY_PATTERN.test(value)) return null;
  return Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? null : value;
}

const textOf = (params: URLSearchParams, key: TextFilter) =>
  (params.get(key) ?? '').slice(0, TEXT_LIMITS[key]);

/**
 * Unknown or malformed parameters fall back to defaults instead of reaching the API. A range
 * that ends before it starts keeps only its start, which is what the backend would refuse.
 */
export function readQuery(params: URLSearchParams): EmailNotificationListQuery {
  const status = params.get('status');
  const eventType = params.get('eventType');
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  const from = day(params.get('from'));
  const to = day(params.get('to'));
  return {
    q: textOf(params, 'q'),
    eventType: eventType !== null && CODE_PATTERN.test(eventType) ? eventType : null,
    recipient: textOf(params, 'recipient'),
    status: STATUSES.includes(status as DeliveryStatus) ? (status as DeliveryStatus) : null,
    from,
    to: from !== null && to !== null && to < from ? null : to,
    referenceModule: textOf(params, 'referenceModule'),
    referenceId: textOf(params, 'referenceId'),
    page: positiveInt(params.get('page'), 1),
    pageSize: pageSizeFrom(params.get('pageSize')),
    sort: SORT_FIELDS.includes(field as NotificationSortField)
      ? {
          field: field as NotificationSortField,
          direction: rawSort.startsWith('-') ? 'desc' : 'asc',
        }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: EmailNotificationListQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of TEXT_FILTERS) {
    if (query[key].trim() !== '') params.set(key, query[key]);
  }
  if (query.eventType) params.set('eventType', query.eventType);
  if (query.status) params.set('status', query.status);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.sort.field !== 'createdAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: EmailNotificationListQuery): boolean {
  return (
    TEXT_FILTERS.some((key) => query[key].trim() !== '') ||
    query.eventType !== null ||
    query.status !== null ||
    query.from !== null ||
    query.to !== null
  );
}

export function toSortField(columnId: string): NotificationSortField {
  return SORT_FIELDS.includes(columnId as NotificationSortField)
    ? (columnId as NotificationSortField)
    : 'createdAt';
}
