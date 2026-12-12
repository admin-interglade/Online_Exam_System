import { type BroadcastChannel, type ReminderSettingsInput } from '@/types/broadcasts';

/** State and rules of the exam reminder settings form. The backend repeats every check. */

export interface ReminderDraft {
  enabled: boolean;
  /** As typed: one text per interval, in hours. */
  intervals: string[];
  channels: BroadcastChannel[];
}

export interface ReminderLimits {
  maxIntervals: number;
  minHours: number;
  maxHours: number;
}

const WHOLE_NUMBER = /^\d+$/;

function hoursOf(value: string): number | null {
  const trimmed = value.trim();
  return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null;
}

/** "3 days before the exam" for 72; an empty hint while the text is not a number. */
export function describeHours(value: string): string {
  const hours = hoursOf(value);
  if (hours === null || hours === 0) return 'Whole hours';
  if (hours % 24 === 0) {
    const days = hours / 24;
    return `${String(days)} ${days === 1 ? 'day' : 'days'} before the exam`;
  }
  return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'} before the exam`;
}

export interface ReminderErrors {
  /** One entry per interval row; null when the row is fine. */
  intervals: (string | null)[];
  /** A problem with the list as a whole. */
  list: string | null;
  channels: string | null;
}

export function reminderErrors(draft: ReminderDraft, limits: ReminderLimits): ReminderErrors {
  const seen = new Set<number>();
  const intervals = draft.intervals.map((value) => {
    const hours = hoursOf(value);
    if (hours === null) return 'Enter a whole number of hours.';
    if (hours < limits.minHours || hours > limits.maxHours) {
      return `Use ${String(limits.minHours)} to ${String(limits.maxHours)} hours.`;
    }
    if (seen.has(hours)) return 'This interval is already in the list.';
    seen.add(hours);
    return null;
  });
  return {
    intervals,
    list:
      draft.intervals.length > limits.maxIntervals
        ? `Use at most ${String(limits.maxIntervals)} intervals.`
        : draft.enabled && draft.intervals.length === 0
          ? 'Add at least one interval to send reminders.'
          : null,
    channels:
      draft.enabled && draft.channels.length === 0
        ? 'Select at least one channel to send reminders.'
        : null,
  };
}

export function toReminderInput(draft: ReminderDraft): ReminderSettingsInput {
  return {
    enabled: draft.enabled,
    intervalsHours: draft.intervals.map(hoursOf).filter((hours): hours is number => hours !== null),
    channels: [...draft.channels],
  };
}
