import {
  type CampaignStatus,
  type CodedOption,
  type EngagementChannel,
  type RunStatus,
  type TargetStudentStatus,
  type TriggerType,
} from '@/types/engagement';
import { type Tone } from '@/types/ui';
import { formatZonedDateTime } from '@/utils/date-time';

/** Plain-language names for the codes the server uses. */

export const STATUS_STYLE: Readonly<Record<CampaignStatus, { label: string; tone: Tone }>> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  ACTIVE: { label: 'Active', tone: 'success' },
  PAUSED: { label: 'Paused', tone: 'warning' },
  ENDED: { label: 'Ended', tone: 'neutral' },
};

export const TRIGGER_LABEL: Readonly<Record<TriggerType, string>> = {
  NEW_MATERIAL: 'New study material',
  PRACTICE_REMINDER: 'Practice reminder',
  UPCOMING_REATTEMPT: 'Upcoming re-attempt',
  NO_ACTIVITY: 'No recent activity',
  REATTEMPT_REGISTRATION_OPEN: 'Re-attempt registration open',
};

export const TRIGGER_HELP: Readonly<Record<TriggerType, string>> = {
  NEW_MATERIAL: 'When a study material the student can see is published.',
  PRACTICE_REMINDER: 'After a number of days without study activity. The later step is stronger.',
  UPCOMING_REATTEMPT: 'A set number of days before the re-attempt date or registration deadline.',
  NO_ACTIVITY: 'After a number of days without any study activity. The later step is stronger.',
  REATTEMPT_REGISTRATION_OPEN: 'The first time registration opens for an eligible student.',
};

export const STUDENT_STATUS_LABEL: Readonly<Record<TargetStudentStatus, string>> = {
  LEVEL_1_NOT_QUALIFIED: 'Not qualified in Level 1',
  REATTEMPT_ELIGIBLE: 'Eligible for a re-attempt',
  NO_RECENT_ACTIVITY: 'No recent activity',
  UPCOMING_REATTEMPT: 'Has an upcoming re-attempt',
};

export const CHANNEL_LABEL: Readonly<Record<EngagementChannel, string>> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  IN_APP: 'In-app',
};

export const FREQUENCY_LABEL: Readonly<Record<string, string>> = {
  DAILY: 'Day',
  WEEKLY: 'Week',
  MONTHLY: 'Month',
};

export const RUN_STYLE: Readonly<Record<RunStatus, { label: string; tone: Tone }>> = {
  RUNNING: { label: 'Running', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
};

/** The server's label for a code when it sent one, otherwise our own. */
export function optionLabel(
  options: readonly CodedOption[],
  code: string,
  fallback: Readonly<Record<string, string>>,
): string {
  return options.find((item) => item.code === code)?.label ?? fallback[code] ?? code;
}

export const channelList = (channels: readonly EngagementChannel[]): string =>
  channels.map((channel) => CHANNEL_LABEL[channel]).join(', ');

export const formatCount = (value: number): string => value.toLocaleString('en-IN');

/** Rates arrive as percentages with two decimals. */
export const formatRate = (value: number): string =>
  `${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;

/** An instant in the organization time zone; the browser's zone only if none is known. */
export function formatDateTime(iso: string | null, timeZone?: string | null): string {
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
