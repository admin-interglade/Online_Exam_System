import { normalizeApiError } from '@/services/api/api-error';
import {
  type FallbackStatus,
  type MessageAttempt,
  type MessageChannel,
  type MessageNotification,
  type MessageStatus,
  type MessageStatusChange,
} from '@/types/messaging';
import { formatZonedDateTime } from '@/utils/date-time';

/** Plain-language explanations of what the backend reports about an SMS or WhatsApp message. */

export const STATUS_LABEL: Readonly<Record<MessageStatus, string>> = {
  QUEUED: 'Queued',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
  REJECTED: 'Rejected',
};

export const STATUS_TEXT: Readonly<Record<MessageStatus, string>> = {
  QUEUED: 'Waiting to be sent.',
  SENT: 'Accepted by the provider. Delivery to the phone is not confirmed yet.',
  DELIVERED: 'The provider confirmed delivery to the recipient’s phone.',
  READ: 'The recipient opened the message.',
  FAILED: 'Could not be sent or delivered. No further automatic attempts are made.',
  EXPIRED: 'Not sent or delivered in time to be useful.',
  REJECTED: 'The provider refused the message.',
};

export const CHANNEL_LABEL: Readonly<Record<MessageChannel, string>> = {
  SMS: 'SMS',
  WHATSAPP: 'WhatsApp',
};

export const FALLBACK_LABEL: Readonly<Record<FallbackStatus, string>> = {
  NOT_REQUIRED: 'Not required',
  QUEUED: 'Queued',
  SENT: 'Sent',
  FAILED: 'Failed',
};

export const FALLBACK_TEXT: Readonly<Record<FallbackStatus, string>> = {
  NOT_REQUIRED: 'No fallback email was needed for this message.',
  QUEUED: 'The same notification was queued as an email and is waiting to be sent.',
  SENT: 'The same notification was sent as an email.',
  FAILED: 'A fallback email was needed but did not go out.',
};

const SOURCE_LABEL: Readonly<Record<MessageStatusChange['source'], string>> = {
  SYSTEM: 'Portal',
  PROVIDER: 'Provider',
  ADMIN: 'Administrator',
};

/** An instant in the organization's time zone once it is known; the browser's zone until then. */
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

/** A calendar day (YYYY-MM-DD) as "7 Dec". */
export function formatDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? day
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export const orDash = (value: string | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : value;

/** "96.4%", or a dash when the backend had nothing to divide by. */
export const formatRate = (rate: number | null): string =>
  rate === null ? '—' : `${rate.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

export const formatCount = (value: number): string => value.toLocaleString('en-IN');

export interface TimelineEntry {
  key: string;
  at: string;
  title: string;
  details: string[];
  tone: 'neutral' | 'success' | 'error';
}

function attemptEntry(attempt: MessageAttempt): TimelineEntry {
  const failed = attempt.outcome === 'FAILED';
  return {
    key: `attempt-${String(attempt.attemptNumber)}`,
    at: attempt.finishedAt,
    title: `Delivery attempt ${String(attempt.attemptNumber)} ${failed ? 'failed' : 'was accepted by the provider'}`,
    details: [
      attempt.provider ? `Provider: ${attempt.provider}` : '',
      attempt.providerMessageId ? `Provider message ID: ${attempt.providerMessageId}` : '',
      failed && (attempt.errorMessage ?? attempt.errorCode)
        ? `Reason: ${[attempt.errorMessage, attempt.errorCode ? `(${attempt.errorCode})` : '']
            .filter(Boolean)
            .join(' ')}`
        : '',
    ].filter((line) => line !== ''),
    tone: failed ? 'error' : 'success',
  };
}

const ENDED_BADLY: readonly MessageStatus[] = ['FAILED', 'EXPIRED', 'REJECTED'];

function changeEntry(change: MessageStatusChange, index: number): TimelineEntry {
  const same = change.fromStatus === change.toStatus;
  return {
    key: `status-${String(index)}`,
    at: change.occurredAt,
    title: !change.fromStatus
      ? `Created as ${STATUS_LABEL[change.toStatus]}`
      : same
        ? `Still ${STATUS_LABEL[change.toStatus]}`
        : `Status changed from ${STATUS_LABEL[change.fromStatus]} to ${STATUS_LABEL[change.toStatus]}`,
    details: [`Reported by: ${SOURCE_LABEL[change.source]}`, change.detail ?? ''].filter(
      (line) => line !== '',
    ),
    tone:
      change.toStatus === 'DELIVERED' || change.toStatus === 'READ'
        ? 'success'
        : ENDED_BADLY.includes(change.toStatus)
          ? 'error'
          : 'neutral',
  };
}

/**
 * Delivery attempts and status changes as one list, oldest first. At the same instant an
 * attempt comes before the status change it caused.
 */
export function buildTimeline(
  notification: Pick<MessageNotification, 'attempts' | 'statusHistory'>,
): TimelineEntry[] {
  const entries = [
    ...notification.attempts.map((attempt) => ({ entry: attemptEntry(attempt), rank: 0 })),
    ...notification.statusHistory.map((change, index) => ({
      entry: changeEntry(change, index),
      rank: 1,
    })),
  ];
  return entries
    .map((item, index) => ({ ...item, index, time: new Date(item.entry.at).getTime() }))
    .sort((a, b) => a.time - b.time || a.rank - b.rank || a.index - b.index)
    .map((item) => item.entry);
}

/** Why the backend refused a retry, in plain language. Nothing is tried again by the browser. */
export function retryFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'conflict':
      return 'This message can no longer be sent again: its status changed, it reached the retry limit, or it is of a kind that is never re-sent. Refresh to see its current state.';
    case 'forbidden':
      return 'You do not have permission to send messages again.';
    case 'notFound':
      return 'This notification no longer exists.';
    default:
      return apiError.userMessage;
  }
}
