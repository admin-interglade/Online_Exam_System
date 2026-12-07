import { normalizeApiError } from '@/services/api/api-error';
import {
  type HistoryChannel,
  type HistoryStatus,
  type MessageChannel,
  type PreferenceValues,
  type StudentHistoryQuery,
} from '@/types/messaging';
import { type Tone } from '@/types/ui';
import { formatZonedDateTime } from '@/utils/date-time';

/** A student's preferences and history: labels and the history's URL state. */

export const PREFERENCE_KEYS = ['sms', 'whatsapp', 'email', 'promotional'] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];

export const PREFERENCE_TEXT: Readonly<
  Record<PreferenceKey, { label: string; description: string }>
> = {
  sms: {
    label: 'SMS',
    description: 'Text messages about your registration, payments, exams and results.',
  },
  whatsapp: {
    label: 'WhatsApp',
    description: 'The same updates as WhatsApp messages.',
  },
  email: {
    label: 'Email',
    description:
      'Exam schedules, reminders, results and announcements by email. Emails about your account and payments are always sent.',
  },
  promotional: {
    label: 'Promotional messages',
    description:
      'Offers and news that are not about your own registration or exams, on the channels you left on.',
  },
};

/** The channel a preference switch belongs to, when the organization may have it switched off. */
export const CHANNEL_OF: Readonly<Partial<Record<PreferenceKey, MessageChannel>>> = {
  sms: 'SMS',
  whatsapp: 'WHATSAPP',
};

export const sameValues = (a: PreferenceValues, b: PreferenceValues): boolean =>
  PREFERENCE_KEYS.every((key) => a[key] === b[key]);

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  return apiError.kind === 'forbidden'
    ? 'You do not have permission to change these preferences.'
    : apiError.kind === 'validation'
      ? 'The server did not accept these preferences. Reload the page and try again.'
      : apiError.userMessage;
}

export const CHANNEL_LABEL: Readonly<Record<HistoryChannel, string>> = {
  SMS: 'SMS',
  WHATSAPP: 'WhatsApp',
  EMAIL: 'Email',
};
export const HISTORY_CHANNELS: readonly HistoryChannel[] = ['SMS', 'WHATSAPP', 'EMAIL'];

export const STATUS_STYLE: Readonly<Record<HistoryStatus, { label: string; tone: Tone }>> = {
  QUEUED: { label: 'Queued', tone: 'neutral' },
  PROCESSING: { label: 'Sending', tone: 'info' },
  SENT: { label: 'Sent', tone: 'primary' },
  DELIVERED: { label: 'Delivered', tone: 'success' },
  READ: { label: 'Read', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
  EXPIRED: { label: 'Expired', tone: 'warning' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  BOUNCED: { label: 'Bounced', tone: 'warning' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export function formatDateTime(iso: string | null, timeZone?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  if (timeZone) {
    try {
      return formatZonedDateTime(iso, timeZone, 'en-IN');
    } catch {
      // An unknown zone name falls through to the browser's zone.
    }
  }
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function day(value: string | null): string | null {
  if (value === null || !DAY_PATTERN.test(value)) return null;
  return Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) ? null : value;
}

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readHistoryQuery(params: URLSearchParams): StudentHistoryQuery {
  const channel = params.get('channel');
  const from = day(params.get('from'));
  const to = day(params.get('to'));
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  return {
    channel: HISTORY_CHANNELS.includes(channel as HistoryChannel)
      ? (channel as HistoryChannel)
      : null,
    from,
    to: from !== null && to !== null && to < from ? null : to,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
  };
}

export function writeHistoryQuery(query: StudentHistoryQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.channel) params.set('channel', query.channel);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export const hasHistoryFilters = (query: StudentHistoryQuery): boolean =>
  query.channel !== null || query.from !== null || query.to !== null;
