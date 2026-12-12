/** Pure rules of broadcast announcements and exam reminders. */

export const TARGET_TYPES = ['ALL', 'SCHOOL', 'CATEGORY', 'LEVEL', 'COMBINATION'] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export const TARGET_TYPE_LABELS: Readonly<Record<TargetType, string>> = {
  ALL: 'All students',
  SCHOOL: 'By school',
  CATEGORY: 'By category',
  LEVEL: 'By exam level',
  COMBINATION: 'Combination',
};

export const BROADCAST_CHANNELS = ['EMAIL', 'SMS', 'IN_APP'] as const;
export type BroadcastChannel = (typeof BROADCAST_CHANNELS)[number];

export const CHANNEL_LABELS: Readonly<Record<BroadcastChannel, string>> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  IN_APP: 'In-app',
};

export const SEND_MODES = ['IMMEDIATE', 'SCHEDULED'] as const;
export type SendMode = (typeof SEND_MODES)[number];

export const BROADCAST_STATUSES = [
  'SCHEDULED',
  'PROCESSING',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

export const BROADCAST_LIMITS = { title: 200, message: 2000, targetIds: 200 } as const;

/** A scheduled time must be at least this far ahead, so the job has not passed it already. */
export const MIN_SCHEDULE_LEAD_SECONDS = 60;
/** How long the job holds a claimed broadcast. A crashed job is taken over after that. */
export const PROCESSING_LOCK_SECONDS = 600;
export const RECIPIENT_BATCH_SIZE = 200;

export interface Targeting {
  readonly targetType: TargetType;
  readonly schoolIds: readonly string[];
  readonly categoryIds: readonly string[];
  readonly examLevelIds: readonly string[];
}

export interface TargetingIssue {
  readonly field: 'schoolIds' | 'categoryIds' | 'examLevelIds' | 'targetType';
  readonly issue: string;
}

/**
 * Which id lists a target type needs. A list that the type does not use must be empty, so what
 * is stored is exactly what was targeted.
 */
export function targetingIssues(targeting: Targeting): TargetingIssue[] {
  const { targetType, schoolIds, categoryIds, examLevelIds } = targeting;
  const lists = { schoolIds, categoryIds, examLevelIds } as const;
  const needed: Readonly<Record<TargetType, readonly (keyof typeof lists)[]>> = {
    ALL: [],
    SCHOOL: ['schoolIds'],
    CATEGORY: ['categoryIds'],
    LEVEL: ['examLevelIds'],
    COMBINATION: [],
  };
  const issues: TargetingIssue[] = [];
  if (targetType === 'COMBINATION') {
    const used = Object.values(lists).filter((list) => list.length > 0).length;
    if (used < 2) {
      issues.push({
        field: 'targetType',
        issue: 'A combination needs at least two of: schools, categories, exam levels',
      });
    }
    return issues;
  }
  for (const [field, list] of Object.entries(lists) as [keyof typeof lists, readonly string[]][]) {
    const required = needed[targetType].includes(field);
    if (required && list.length === 0) issues.push({ field, issue: 'Select at least one' });
    if (!required && list.length > 0) {
      issues.push({ field, issue: 'Not used by this target audience' });
    }
  }
  return issues;
}

/** Only a broadcast that is still waiting for its time can be changed or cancelled. */
export function isEditable(status: BroadcastStatus): boolean {
  return status === 'SCHEDULED';
}

export type BroadcastAction = 'EDIT' | 'CANCEL';

// --- delivery states ----------------------------------------------------------------------------

/**
 * What became of one recipient on one channel, derived from the linked notification:
 * SKIPPED = nothing was queued (see the reason); UNREAD / READ = an in-app notification.
 */
export const DELIVERY_STATES = [
  'QUEUED',
  'SENT',
  'DELIVERED',
  'FAILED',
  'SKIPPED',
  'UNREAD',
  'READ',
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export const SKIP_REASONS = [
  'NO_ACTIVE_TEMPLATE',
  'OPTED_OUT',
  'CHANNEL_DISABLED',
  'INVALID_RECIPIENT',
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const SKIP_REASON_LABELS: Readonly<Record<SkipReason, string>> = {
  NO_ACTIVE_TEMPLATE: 'No active template exists for announcements on this channel.',
  OPTED_OUT: 'The student opted out of this channel.',
  CHANNEL_DISABLED: 'The channel is switched off for the organization.',
  INVALID_RECIPIENT: 'The student has no valid contact for this channel.',
};

export type StateCounts = Readonly<Partial<Record<DeliveryState, number>>>;

const of = (counts: StateCounts, ...states: DeliveryState[]) =>
  states.reduce((sum, state) => sum + (counts[state] ?? 0), 0);

/** A percentage with one decimal; null when there is nothing to divide by. */
export function percent(part: number, total: number): number | null {
  return total <= 0 ? null : Math.round((part / total) * 1000) / 10;
}

export interface ChannelStatistics {
  readonly total: number;
  /** Waiting to be sent. */
  readonly queued: number;
  /** Handed to the provider (includes the delivered ones). */
  readonly sent: number;
  readonly delivered: number;
  /** Not delivered: failed at the provider, or never queued (`skipped`). */
  readonly failed: number;
  readonly skipped: number;
}

export function channelStatistics(counts: StateCounts): ChannelStatistics {
  return {
    total: of(counts, 'QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'SKIPPED'),
    queued: of(counts, 'QUEUED'),
    sent: of(counts, 'SENT', 'DELIVERED'),
    delivered: of(counts, 'DELIVERED'),
    failed: of(counts, 'FAILED', 'SKIPPED'),
    skipped: of(counts, 'SKIPPED'),
  };
}

export interface InAppStatistics {
  readonly created: number;
  readonly read: number;
  readonly unread: number;
}

export function inAppStatistics(counts: StateCounts): InAppStatistics {
  return {
    created: of(counts, 'UNREAD', 'READ'),
    read: of(counts, 'READ'),
    unread: of(counts, 'UNREAD'),
  };
}

export interface DeliveryTotals {
  /** Deliveries: one per recipient and channel. */
  readonly total: number;
  /** Handed over: sent by email or SMS, or created in the app. */
  readonly successful: number;
  readonly delivered: number;
  readonly failed: number;
  readonly pending: number;
  readonly deliveryRate: number | null;
  readonly failureRate: number | null;
}

export function deliveryTotals(byChannel: Readonly<Record<BroadcastChannel, StateCounts>>) {
  const email = channelStatistics(byChannel.EMAIL);
  const sms = channelStatistics(byChannel.SMS);
  const inApp = inAppStatistics(byChannel.IN_APP);
  const total = email.total + sms.total + inApp.created;
  const successful = email.sent + sms.sent + inApp.created;
  const failed = email.failed + sms.failed;
  const totals: DeliveryTotals = {
    total,
    successful,
    delivered: email.delivered + sms.delivered + inApp.created,
    failed,
    pending: email.queued + sms.queued,
    deliveryRate: percent(successful, total),
    failureRate: percent(failed, total),
  };
  return { totals, email, sms, inApp };
}

// --- exam reminders -----------------------------------------------------------------------------

export const REMINDER_LIMITS = { maxIntervals: 5, minHours: 1, maxHours: 720 } as const;

/** Distinct intervals, longest first: the order in which they come due. */
export function normalizeIntervals(hours: readonly number[]): number[] {
  return [...new Set(hours)].sort((a, b) => b - a);
}

/**
 * Of the intervals that are due and not handled yet, the shortest is the one to send; the longer
 * ones are superseded, so a student never gets two reminders at once (for example when an exam
 * is scheduled less than the longest interval ahead).
 */
export function splitDueIntervals(
  due: readonly number[],
): { send: number; superseded: number[] } | null {
  if (due.length === 0) return null;
  const sorted = [...due].sort((a, b) => a - b);
  const [send = 0, ...superseded] = sorted;
  return { send, superseded };
}

export function describeInterval(hours: number): string {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return days === 1 ? '1 day' : `${String(days)} days`;
  }
  return hours === 1 ? '1 hour' : `${String(hours)} hours`;
}
