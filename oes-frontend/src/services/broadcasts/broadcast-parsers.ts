import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  type AudiencePreview,
  type Broadcast,
  type BroadcastAction,
  type BroadcastChannel,
  type BroadcastStatistics,
  type BroadcastStatus,
  type BroadcastSummary,
  type ChannelStatistics,
  type FailedDelivery,
  type NamedTarget,
  type Page,
  type ReminderSettings,
  type SendMode,
  type TargetOptions,
  type TargetType,
} from '@/types/broadcasts';

/*
 * Parsers of the broadcast APIs. A missing or malformed required value throws, so a screen shows
 * its error state instead of a guessed status or count.
 */

export const TARGET_TYPES: readonly TargetType[] = [
  'ALL',
  'SCHOOL',
  'CATEGORY',
  'LEVEL',
  'COMBINATION',
];
export const BROADCAST_CHANNELS: readonly BroadcastChannel[] = ['EMAIL', 'SMS', 'IN_APP'];
export const BROADCAST_STATUSES: readonly BroadcastStatus[] = [
  'SCHEDULED',
  'PROCESSING',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
];
const SEND_MODES: readonly SendMode[] = ['IMMEDIATE', 'SCHEDULED'];
const ACTIONS: readonly BroadcastAction[] = ['EDIT', 'CANCEL'];

const channel = (value: unknown) => oneOf(value, BROADCAST_CHANNELS);
const channels = (value: unknown) => list(value).map(channel);

/** A percentage, or null when there is nothing to divide by. */
function rate(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

function parsePage<TItem>(
  payload: unknown,
  what: string,
  read: (value: unknown) => TItem,
): Page<TItem> {
  try {
    const raw = record(payload);
    return { items: list(raw.data).map(read), page: pageMeta(record(raw.meta).pagination) };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

function named(value: unknown): NamedTarget {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
}

function readTargetOptions(value: unknown): TargetOptions {
  const raw = record(value);
  const limits = record(raw.limits);
  return {
    targetTypes: list(raw.targetTypes).map((item) => {
      const option = record(item);
      return { code: oneOf(option.code, TARGET_TYPES), label: text(option.label) };
    }),
    channels: list(raw.channels).map((item) => {
      const option = record(item);
      return { code: channel(option.code), label: text(option.label) };
    }),
    schools: list(raw.schools).map(named),
    categories: list(raw.categories).map(named),
    examLevels: list(raw.examLevels).map(named),
    timeZone: text(raw.timeZone),
    limits: { title: count(limits.title), message: count(limits.message) },
  };
}

function readPreview(value: unknown): AudiencePreview {
  const raw = record(value);
  return {
    totalEligible: count(raw.totalEligible),
    channels: list(raw.channels).map((item) => {
      const entry = record(item);
      return {
        channel: channel(entry.channel),
        label: text(entry.label),
        eligible: count(entry.eligible),
        ready: bool(entry.ready),
        issue: nullableText(entry.issue),
      };
    }),
    generatedAt: text(raw.generatedAt),
  };
}

function readSummary(value: unknown): BroadcastSummary {
  const raw = record(value);
  return {
    broadcastId: text(raw.broadcastId),
    reference: text(raw.reference),
    title: text(raw.title),
    targetType: oneOf(raw.targetType, TARGET_TYPES),
    targetTypeLabel: text(raw.targetTypeLabel),
    channels: channels(raw.channels),
    sendMode: oneOf(raw.sendMode, SEND_MODES),
    scheduledAt: nullableText(raw.scheduledAt),
    status: oneOf(raw.status, BROADCAST_STATUSES),
    totalRecipients: count(raw.totalRecipients),
    sentCount: count(raw.sentCount),
    deliveredCount: count(raw.deliveredCount),
    failedCount: count(raw.failedCount),
    pendingCount: count(raw.pendingCount),
    createdAt: text(raw.createdAt),
    createdBy: nullableText(raw.createdBy),
    // An action this client does not know is not offered.
    allowedActions: list(raw.allowedActions).filter((action): action is BroadcastAction =>
      ACTIONS.includes(action as BroadcastAction),
    ),
  };
}

function readBroadcast(value: unknown): Broadcast {
  const raw = record(value);
  const targets = record(raw.targets);
  if (typeof raw.message !== 'string') throw new ShapeError();
  return {
    ...readSummary(value),
    message: raw.message,
    targets: {
      schools: list(targets.schools).map(named),
      categories: list(targets.categories).map(named),
      examLevels: list(targets.examLevels).map(named),
    },
    timeZone: text(raw.timeZone),
    scheduledDate: nullableText(raw.scheduledDate),
    scheduledTime: nullableText(raw.scheduledTime),
    startedAt: nullableText(raw.startedAt),
    completedAt: nullableText(raw.completedAt),
    cancelledAt: nullableText(raw.cancelledAt),
    cancelledBy: nullableText(raw.cancelledBy),
    failureReason: nullableText(raw.failureReason),
    updatedAt: text(raw.updatedAt),
  };
}

function channelStatistics(value: unknown): ChannelStatistics | null {
  if (value === null) return null;
  const raw = record(value);
  return {
    total: count(raw.total),
    queued: count(raw.queued),
    sent: count(raw.sent),
    delivered: count(raw.delivered),
    failed: count(raw.failed),
    skipped: count(raw.skipped),
  };
}

function readStatistics(value: unknown): BroadcastStatistics {
  const raw = record(value);
  const totals = record(raw.totals);
  const inApp = raw.inApp === null ? null : record(raw.inApp);
  return {
    broadcastId: text(raw.broadcastId),
    status: oneOf(raw.status, BROADCAST_STATUSES),
    channels: channels(raw.channels),
    totalRecipients: count(raw.totalRecipients),
    recipientsResolved: bool(raw.recipientsResolved),
    totals: {
      total: count(totals.total),
      successful: count(totals.successful),
      delivered: count(totals.delivered),
      failed: count(totals.failed),
      pending: count(totals.pending),
      deliveryRate: rate(totals.deliveryRate),
      failureRate: rate(totals.failureRate),
    },
    email: channelStatistics(raw.email),
    sms: channelStatistics(raw.sms),
    inApp: inApp
      ? { created: count(inApp.created), read: count(inApp.read), unread: count(inApp.unread) }
      : null,
    generatedAt: text(raw.generatedAt),
  };
}

function readFailedDelivery(value: unknown): FailedDelivery {
  const raw = record(value);
  return {
    id: text(raw.id),
    studentName: nullableText(raw.studentName),
    channel: channel(raw.channel),
    recipient: text(raw.recipient),
    state: oneOf(raw.state, ['FAILED', 'SKIPPED'] as const),
    reason: text(raw.reason),
    notificationStatus: nullableText(raw.notificationStatus),
    retryCount: nullableCount(raw.retryCount),
    emailNotificationId: nullableText(raw.emailNotificationId),
    messageNotificationId: nullableText(raw.messageNotificationId),
    createdAt: text(raw.createdAt),
  };
}

function readReminderSettings(value: unknown): ReminderSettings {
  const raw = record(value);
  const limits = record(raw.limits);
  return {
    enabled: bool(raw.enabled),
    intervalsHours: list(raw.intervalsHours).map(count),
    channels: channels(raw.channels),
    availableChannels: list(raw.availableChannels).map((item) => {
      const option = record(item);
      return { code: channel(option.code), label: text(option.label) };
    }),
    limits: {
      maxIntervals: count(limits.maxIntervals),
      minHours: count(limits.minHours),
      maxHours: count(limits.maxHours),
    },
    updatedAt: nullableText(raw.updatedAt),
    updatedBy: nullableText(raw.updatedBy),
  };
}

export const parseTargetOptions = (payload: unknown) =>
  parseEnvelope(payload, 'broadcast options', readTargetOptions);
export const parsePreview = (payload: unknown) =>
  parseEnvelope(payload, 'audience preview', readPreview);
export const parseBroadcast = (payload: unknown) =>
  parseEnvelope(payload, 'broadcast', readBroadcast);
export const parseBroadcastPage = (payload: unknown) =>
  parsePage(payload, 'broadcast list', readSummary);
export const parseStatistics = (payload: unknown) =>
  parseEnvelope(payload, 'broadcast statistics', readStatistics);
export const parseFailedDeliveryPage = (payload: unknown) =>
  parsePage(payload, 'failed delivery list', readFailedDelivery);
export const parseReminderSettings = (payload: unknown) =>
  parseEnvelope(payload, 'exam reminder settings', readReminderSettings);
