import {
  type BroadcastChannel,
  type BroadcastStatus,
  type NamedTarget,
  type TargetType,
} from '@/types/broadcasts';
import { formatZonedDateTime } from '@/utils/date-time';

export const STATUS_LABEL: Readonly<Record<BroadcastStatus, string>> = {
  SCHEDULED: 'Scheduled',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  FAILED: 'Failed',
};

export const STATUS_DESCRIPTION: Readonly<Record<BroadcastStatus, string>> = {
  SCHEDULED: 'Waiting for its scheduled time. It can still be changed or cancelled.',
  PROCESSING: 'Notifications are being created and sent. The numbers update as they are delivered.',
  COMPLETED: 'Every notification has been sent, delivered or has failed.',
  CANCELLED: 'Cancelled before processing started. Nothing was sent.',
  FAILED: 'Processing could not be completed.',
};

export const CHANNEL_LABEL: Readonly<Record<BroadcastChannel, string>> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  IN_APP: 'In-app',
};

export const TARGET_LABEL: Readonly<Record<TargetType, string>> = {
  ALL: 'All students',
  SCHOOL: 'By school',
  CATEGORY: 'By category',
  LEVEL: 'By exam level',
  COMBINATION: 'Combination',
};

export const channelList = (channels: readonly BroadcastChannel[]): string =>
  channels.map((channel) => CHANNEL_LABEL[channel]).join(', ');

export const formatCount = (value: number): string => value.toLocaleString('en-IN');

export const formatRate = (value: number | null): string =>
  value === null ? '—' : `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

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

/** "Schools: A, B · Categories: Junior", or "All students". */
export function describeAudience(
  targetTypeLabel: string,
  targets: { schools: NamedTarget[]; categories: NamedTarget[]; examLevels: NamedTarget[] },
): string {
  const parts = [
    ['Schools', targets.schools],
    ['Categories', targets.categories],
    ['Exam levels', targets.examLevels],
  ] as const;
  const described = parts
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => `${label}: ${items.map((item) => item.name).join(', ')}`);
  return described.length === 0 ? targetTypeLabel : described.join(' · ');
}
