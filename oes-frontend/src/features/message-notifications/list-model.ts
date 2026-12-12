import {
  type MessageChannel,
  type MessageFilters,
  type MessageNotificationListQuery,
  type MessageSortField,
  type MessageStatus,
} from '@/types/messaging';

/** Dashboard and history keep filters, sort and page in the URL, so "back" restores them. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly MessageSortField[] = ['createdAt', 'sentAt'];
export const STATUSES: readonly MessageStatus[] = [
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'EXPIRED',
  'REJECTED',
];
export const CHANNELS: readonly MessageChannel[] = ['SMS', 'WHATSAPP'];
const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TEXT_LIMITS = { q: 100, recipient: 50 } as const;
export type TextFilter = keyof typeof TEXT_LIMITS;
export const TEXT_FILTERS: readonly TextFilter[] = ['q', 'recipient'];

export const DEFAULT_QUERY: MessageNotificationListQuery = {
  q: '',
  eventType: null,
  channel: null,
  status: null,
  provider: null,
  recipient: '',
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

function day(value: string | null): string | null {
  if (value === null || !DAY_PATTERN.test(value)) return null;
  return Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? null : value;
}

const code = (value: string | null) => (value !== null && CODE_PATTERN.test(value) ? value : null);

/**
 * Unknown or malformed parameters fall back to defaults instead of reaching the API. A range
 * that ends before it starts keeps only its start, which is what the backend would refuse.
 */
export function readQuery(params: URLSearchParams): MessageNotificationListQuery {
  const status = params.get('status');
  const channel = params.get('channel');
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  const from = day(params.get('from'));
  const to = day(params.get('to'));
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  return {
    q: (params.get('q') ?? '').slice(0, TEXT_LIMITS.q),
    eventType: code(params.get('eventType')),
    channel: CHANNELS.includes(channel as MessageChannel) ? (channel as MessageChannel) : null,
    status: STATUSES.includes(status as MessageStatus) ? (status as MessageStatus) : null,
    provider: code(params.get('provider')),
    recipient: (params.get('recipient') ?? '').slice(0, TEXT_LIMITS.recipient),
    from,
    to: from !== null && to !== null && to < from ? null : to,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as MessageSortField)
      ? { field: field as MessageSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: MessageNotificationListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.recipient.trim() !== '') params.set('recipient', query.recipient);
  if (query.eventType) params.set('eventType', query.eventType);
  if (query.channel) params.set('channel', query.channel);
  if (query.status) params.set('status', query.status);
  if (query.provider) params.set('provider', query.provider);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.sort.field !== 'createdAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

/** The filters the dashboard metrics share with the list (everything but search, sort, page). */
export function filtersOf(query: MessageNotificationListQuery): MessageFilters {
  return {
    eventType: query.eventType,
    channel: query.channel,
    status: query.status,
    provider: query.provider,
    recipient: query.recipient,
    from: query.from,
    to: query.to,
  };
}

export function hasFilters(query: MessageNotificationListQuery): boolean {
  return (
    query.q.trim() !== '' ||
    query.recipient.trim() !== '' ||
    query.eventType !== null ||
    query.channel !== null ||
    query.status !== null ||
    query.provider !== null ||
    query.from !== null ||
    query.to !== null
  );
}

/**
 * The recipient filter takes a user id or digits of a phone number. Anything else (letters, a
 * partial id) cannot match, so it is flagged instead of sent.
 */
export function recipientProblem(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || UUID_PATTERN.test(trimmed)) return undefined;
  if (!/^[+\d\s()-]+$/.test(trimmed)) return 'Enter digits of a phone number, or a full user ID.';
  return trimmed.replace(/\D/g, '').length < 3 ? 'Enter at least 3 digits.' : undefined;
}

export function toSortField(columnId: string): MessageSortField {
  return SORT_FIELDS.includes(columnId as MessageSortField)
    ? (columnId as MessageSortField)
    : 'createdAt';
}
