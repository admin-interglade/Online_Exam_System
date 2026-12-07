import {
  type DeliveryAttempt,
  type DeliveryStatus,
  type EmailNotification,
  type StatusChange,
} from '@/types/email';
import { formatZonedDateTime } from '@/utils/date-time';

/** Plain-language explanations of what the backend reports about an email. */

export const STATUS_LABEL: Readonly<Record<DeliveryStatus, string>> = {
  QUEUED: 'Queued',
  PROCESSING: 'Sending',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  BOUNCED: 'Bounced',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

export const STATUS_TEXT: Readonly<Record<DeliveryStatus, string>> = {
  QUEUED: 'Waiting to be sent.',
  PROCESSING: 'Being handed to the email provider now.',
  SENT: 'Accepted by the email provider. Delivery to the inbox is not confirmed yet.',
  DELIVERED: 'The email provider confirmed delivery to the recipient’s mail server.',
  BOUNCED: 'The recipient’s mail server rejected the email.',
  FAILED: 'Could not be sent. No further attempts are made.',
  CANCELLED: 'Cancelled before it was sent.',
};

const SOURCE_LABEL: Readonly<Record<StatusChange['source'], string>> = {
  SYSTEM: 'Portal',
  PROVIDER: 'Email provider',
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

export const orDash = (value: string | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : value;

export interface TimelineEntry {
  key: string;
  at: string;
  title: string;
  /** Extra lines: who reported it, provider references, the error. */
  details: string[];
  tone: 'neutral' | 'success' | 'error';
}

function attemptEntry(attempt: DeliveryAttempt): TimelineEntry {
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

function changeEntry(change: StatusChange, index: number): TimelineEntry {
  return {
    key: `status-${String(index)}`,
    at: change.occurredAt,
    title: change.fromStatus
      ? `Status changed from ${STATUS_LABEL[change.fromStatus]} to ${STATUS_LABEL[change.toStatus]}`
      : `Created as ${STATUS_LABEL[change.toStatus]}`,
    details: [`Reported by: ${SOURCE_LABEL[change.source]}`, change.detail ?? ''].filter(
      (line) => line !== '',
    ),
    tone:
      change.toStatus === 'DELIVERED'
        ? 'success'
        : change.toStatus === 'FAILED' || change.toStatus === 'BOUNCED'
          ? 'error'
          : 'neutral',
  };
}

/**
 * Delivery attempts and status changes as one list, oldest first. At the same instant an
 * attempt comes before the status change it caused.
 */
export function buildTimeline(
  notification: Pick<EmailNotification, 'attempts' | 'statusHistory'>,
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
