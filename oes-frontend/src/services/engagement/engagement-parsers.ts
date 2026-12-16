import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  isRecord,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  ANCHORS,
  CADENCE_FREQUENCIES,
  type Campaign,
  CAMPAIGN_STATUSES,
  type CampaignDefaults,
  type CampaignDetail,
  type CampaignLimits,
  type CampaignMetrics,
  type CampaignOptions,
  type CampaignPage,
  type CampaignPerformance,
  type CampaignRun,
  type ChannelMetrics,
  type CodedOption,
  type CommunicationPreferences,
  type DayMetrics,
  ENGAGEMENT_CHANNELS,
  ENGAGEMENT_NOTIFICATION_STATUSES,
  type EngagementCounts,
  type EngagementMetrics,
  type EngagementNotification,
  type EngagementNotificationPage,
  type EngagementRates,
  type EngagementTotals,
  type NamedOption,
  type NumberRange,
  type OpenedNotification,
  REMINDER_STATUSES,
  RUN_STATUSES,
  STUDENT_STATUSES,
  type TemplateEventOption,
  TRIGGER_TYPES,
  type TriggerConfig,
  type TriggerOption,
  type UpcomingReminder,
} from '@/types/engagement';

/*
 * Readers for the engagement responses (docs/engagement-campaigns-api.md). Required ids, statuses
 * and settings are strict: a broken response becomes an ApiError and the screen shows its error
 * state. Optional parts the contract leaves open (options lists, limits, pagination meta, the
 * performance summary) are read tolerantly. Only whitelisted fields are copied, so nothing else
 * the server might send can reach the UI.
 */

const nullable = <T>(value: unknown, read: (item: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

/** Words from a code: `NO_ACTIVITY` becomes "No activity". Used only when the server sends no label. */
export function humanize(code: string): string {
  const words = code
    .replace(/^ENGAGEMENT_/, '')
    .toLowerCase()
    .replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function numberList(value: unknown): number[] {
  return list(value).map((item) => count(item));
}

/** A count that may be missing (read as 0) but must not be malformed. */
function countOrZero(value: unknown): number {
  return value === undefined || value === null ? 0 : count(value);
}

function rate(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ShapeError();
  return value;
}

/* ------------------------------ Campaigns ------------------------------ */

export function readTriggerConfig(value: unknown): TriggerConfig {
  if (value === null || value === undefined) return {};
  const raw = record(value);
  const config: TriggerConfig = {};
  if (raw.inactiveDays !== undefined) config.inactiveDays = numberList(raw.inactiveDays);
  if (raw.daysBefore !== undefined) config.daysBefore = numberList(raw.daysBefore);
  if (raw.anchor !== undefined && raw.anchor !== null) config.anchor = oneOf(raw.anchor, ANCHORS);
  if (raw.lookbackHours !== undefined && raw.lookbackHours !== null) {
    config.lookbackHours = count(raw.lookbackHours);
  }
  return config;
}

function readPerformance(value: unknown): CampaignPerformance {
  const raw = record(value);
  return {
    sent: countOrZero(raw.sent),
    delivered: countOrZero(raw.delivered),
    opened: countOrZero(raw.opened),
    reRegistrationCompleted: countOrZero(raw.reRegistrationCompleted),
  };
}

export function readCampaign(value: unknown): Campaign {
  const raw = record(value);
  const target = record(raw.target);
  const cadence = record(raw.cadence);
  const inApp = nullable(raw.inApp, record);
  return {
    id: text(raw.id),
    name: text(raw.name),
    description: nullableText(raw.description) ?? '',
    target: {
      studentStatus: oneOf(target.studentStatus, STUDENT_STATUSES),
      categoryIds: target.categoryIds === undefined ? [] : list(target.categoryIds).map(text),
      schoolIds: target.schoolIds === undefined ? [] : list(target.schoolIds).map(text),
    },
    triggerType: oneOf(raw.triggerType, TRIGGER_TYPES),
    triggerConfig: readTriggerConfig(raw.triggerConfig),
    channels: list(raw.channels).map((item) => oneOf(item, ENGAGEMENT_CHANNELS)),
    templateEvent: text(raw.templateEvent),
    inApp: inApp
      ? { title: nullableText(inApp.title) ?? '', message: nullableText(inApp.message) ?? '' }
      : null,
    cadence: {
      frequency: oneOf(cadence.frequency, CADENCE_FREQUENCIES),
      maxMessagesPerPeriod: count(cadence.maxMessagesPerPeriod),
    },
    cooldownHours: count(raw.cooldownHours),
    maxMessagesPerStudentPerPeriod: count(raw.maxMessagesPerStudentPerPeriod),
    attributionDays: nullable(raw.attributionDays, count),
    startDate: text(raw.startDate),
    endDate: nullableText(raw.endDate),
    status: oneOf(raw.status, CAMPAIGN_STATUSES),
    version: count(raw.version),
    createdAt: nullableText(raw.createdAt),
    updatedAt: nullableText(raw.updatedAt),
    performance: nullable(raw.performance ?? raw.performanceSummary, readPerformance),
  };
}

function readRun(value: unknown): CampaignRun {
  const raw = record(value);
  const runAt = text(raw.runAt);
  return {
    id: nullableText(raw.id) ?? runAt,
    runAt,
    targetCount: count(raw.targetCount),
    queuedCount: count(raw.queuedCount),
    skippedCount: count(raw.skippedCount),
    failedCount: count(raw.failedCount),
    status: oneOf(raw.status, RUN_STATUSES),
    error: nullableText(raw.error),
  };
}

/** The campaign itself, or wrapped as `{ campaign }`. */
function unwrapCampaign(data: unknown): unknown {
  return isRecord(data) && isRecord(data.campaign) ? data.campaign : data;
}

export const parseCampaign = (payload: unknown): Campaign =>
  parseEnvelope(payload, 'campaign', (data) => readCampaign(unwrapCampaign(data)));

/** The campaign plus its last runs: `{ campaign, runs }`, or the campaign with a `runs` list. */
export const parseCampaignDetail = (payload: unknown): CampaignDetail =>
  parseEnvelope(payload, 'campaign', (data) => {
    const raw = record(data);
    const runs = raw.runs ?? raw.recentRuns ?? raw.lastRuns;
    return {
      campaign: readCampaign(unwrapCampaign(raw)),
      runs: runs === undefined || runs === null ? [] : list(runs).map(readRun),
    };
  });

/** `{ data: [...], meta: { pagination } }`, or the page fields straight in `meta`. */
function readPagination(meta: unknown, length: number) {
  const raw = isRecord(meta) ? (isRecord(meta.pagination) ? meta.pagination : meta) : {};
  const optional = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
  const pageSize = optional(raw.pageSize) ?? Math.max(length, 1);
  const totalItems = optional(raw.totalItems) ?? optional(raw.total) ?? length;
  return {
    page: optional(raw.page) ?? 1,
    pageSize,
    totalItems,
    totalPages: optional(raw.totalPages) ?? Math.max(1, Math.ceil(totalItems / pageSize)),
  };
}

function parsePaged<T>(payload: unknown, what: string, read: (item: unknown) => T) {
  try {
    const raw = record(payload);
    const items = list(raw.data).map(read);
    return {
      items,
      meta: isRecord(raw.meta) ? raw.meta : {},
      ...readPagination(raw.meta, items.length),
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

export function parseCampaignPage(payload: unknown): CampaignPage {
  const { items, page, pageSize, totalItems, totalPages } = parsePaged(
    payload,
    'campaign list',
    readCampaign,
  );
  return { items, page, pageSize, totalItems, totalPages };
}

/* ------------------------------ Options ------------------------------ */

/** A code, or `{ code | value | id, label | name }`. */
function readCoded(value: unknown): CodedOption {
  if (typeof value === 'string' && value.trim() !== '')
    return { code: value, label: humanize(value) };
  const raw = record(value);
  const code = text(raw.code ?? raw.value ?? raw.id);
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label : null;
  const name = typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name : null;
  return { code, label: label ?? name ?? humanize(code) };
}

function readCodedList(value: unknown): CodedOption[] {
  return value === undefined || value === null ? [] : list(value).map(readCoded);
}

function readTrigger(value: unknown): TriggerOption {
  const base = readCoded(value);
  const raw = isRecord(value) ? value : {};
  const events = raw.templateEvents ?? raw.templateEvent;
  return {
    ...base,
    description: nullableText(raw.description),
    templateEvents:
      typeof events === 'string'
        ? [events]
        : Array.isArray(events)
          ? events.map((item) => readCoded(item).code)
          : [],
    defaultConfig: isRecord(raw.defaultConfig) ? readTriggerConfig(raw.defaultConfig) : null,
  };
}

function readTemplateEvent(value: unknown): TemplateEventOption {
  const base = readCoded(value);
  const type = isRecord(value) ? value.triggerType : null;
  return {
    ...base,
    triggerType: TRIGGER_TYPES.find((item) => item === type) ?? null,
  };
}

function readNamed(value: unknown): NamedOption {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
}

/** The limits of the contract; the server's own numbers win when it sends them. */
export const DEFAULT_LIMITS: CampaignLimits = {
  nameMax: 120,
  descriptionMax: 500,
  inAppTitleMax: 120,
  inAppMessageMax: 500,
  maxMessagesPerPeriod: { min: 1, max: 20 },
  cooldownHoursMin: 1,
  maxMessagesPerStudentMin: 1,
  attributionDays: { min: 1, max: 60 },
  inactiveDays: { min: 1, max: 365, maxItems: 5 },
  daysBefore: { min: 0, max: 365, maxItems: 10 },
  lookbackHours: { min: 1, max: 720 },
};

function wholeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function readRange(value: unknown, fallback: NumberRange): NumberRange {
  if (!isRecord(value)) return fallback;
  return {
    min: wholeNumber(value.min, fallback.min),
    max: typeof value.max === 'number' ? wholeNumber(value.max, fallback.max ?? 0) : fallback.max,
  };
}

function readItemsRange<T extends NumberRange & { maxItems: number }>(
  value: unknown,
  fallback: T,
): T {
  const range = readRange(value, fallback);
  const maxItems = isRecord(value)
    ? wholeNumber(value.maxItems, fallback.maxItems)
    : fallback.maxItems;
  return { ...fallback, ...range, maxItems };
}

export function readLimits(value: unknown): CampaignLimits {
  const raw = isRecord(value) ? value : {};
  const d = DEFAULT_LIMITS;
  return {
    nameMax: wholeNumber(raw.nameMax, d.nameMax),
    descriptionMax: wholeNumber(raw.descriptionMax, d.descriptionMax),
    inAppTitleMax: wholeNumber(raw.inAppTitleMax, d.inAppTitleMax),
    inAppMessageMax: wholeNumber(raw.inAppMessageMax, d.inAppMessageMax),
    maxMessagesPerPeriod: readRange(raw.maxMessagesPerPeriod, d.maxMessagesPerPeriod),
    cooldownHoursMin: wholeNumber(raw.cooldownHoursMin, d.cooldownHoursMin),
    maxMessagesPerStudentMin: wholeNumber(
      raw.maxMessagesPerStudentPerPeriodMin,
      d.maxMessagesPerStudentMin,
    ),
    attributionDays: readRange(raw.attributionDays, d.attributionDays),
    inactiveDays: readItemsRange(raw.inactiveDays, d.inactiveDays),
    daysBefore: readItemsRange(raw.daysBefore, d.daysBefore),
    lookbackHours: readRange(raw.lookbackHours, d.lookbackHours),
  };
}

function readDefaults(value: unknown): CampaignDefaults | null {
  if (!isRecord(value)) return null;
  const cadence = record(value.cadence);
  return {
    cadence: {
      frequency: oneOf(cadence.frequency, CADENCE_FREQUENCIES),
      maxMessagesPerPeriod: count(cadence.maxMessagesPerPeriod),
    },
    cooldownHours: count(value.cooldownHours),
    maxMessagesPerStudentPerPeriod: count(value.maxMessagesPerStudentPerPeriod),
    attributionDays: count(value.attributionDays),
  };
}

export const parseCampaignOptions = (payload: unknown): CampaignOptions =>
  parseEnvelope(payload, 'campaign options', (data) => {
    const raw = record(data);
    const timeZone = typeof raw.timeZone === 'string' && raw.timeZone !== '' ? raw.timeZone : null;
    return {
      triggerTypes: list(raw.triggerTypes ?? raw.triggers).map(readTrigger),
      channels: readCodedList(raw.channels),
      templateEvents: (raw.templateEvents === undefined || raw.templateEvents === null
        ? []
        : list(raw.templateEvents)
      ).map(readTemplateEvent),
      statuses: readCodedList(raw.statuses),
      frequencies: readCodedList(raw.frequencies),
      studentStatuses: readCodedList(raw.studentStatuses),
      categories: raw.categories === undefined ? [] : list(raw.categories).map(readNamed),
      schools: raw.schools === undefined ? [] : list(raw.schools).map(readNamed),
      limits: readLimits(raw.limits),
      defaults: readDefaults(raw.defaults),
      timeZone,
    };
  });

/* ------------------------------ Metrics ------------------------------ */

function readCounts(raw: UnknownRecord): EngagementCounts {
  return {
    audience: countOrZero(raw.audience),
    queued: countOrZero(raw.queued),
    sent: countOrZero(raw.sent),
    delivered: countOrZero(raw.delivered),
    opened: countOrZero(raw.opened),
    clicked: countOrZero(raw.clicked),
    failed: countOrZero(raw.failed),
    materialViews: countOrZero(raw.materialViews),
    practiceStarts: countOrZero(raw.practiceStarts),
    practiceCompletions: countOrZero(raw.practiceCompletions),
    reRegistrationStarted: countOrZero(raw.reRegistrationStarted),
    reRegistrationCompleted: countOrZero(raw.reRegistrationCompleted),
  };
}

function readRates(raw: UnknownRecord): EngagementRates {
  return {
    deliveryRate: rate(raw.deliveryRate),
    openRate: rate(raw.openRate),
    clickRate: rate(raw.clickRate),
    reRegistrationConversionRate: rate(raw.reRegistrationConversionRate),
  };
}

const readTotals = (value: unknown): EngagementTotals => {
  const raw = record(value);
  return { ...readCounts(raw), ...readRates(raw) };
};

function readChannelMetrics(value: unknown): ChannelMetrics {
  const raw = record(value);
  return {
    channel: oneOf(raw.channel, ENGAGEMENT_CHANNELS),
    sent: countOrZero(raw.sent),
    delivered: countOrZero(raw.delivered),
    opened: countOrZero(raw.opened),
    clicked: countOrZero(raw.clicked),
    failed: countOrZero(raw.failed),
    deliveryRate: rate(raw.deliveryRate),
    openRate: rate(raw.openRate),
    clickRate: rate(raw.clickRate),
  };
}

function readCampaignMetrics(value: unknown): CampaignMetrics {
  const raw = record(value);
  return { campaignId: text(raw.campaignId), name: text(raw.name), ...readTotals(raw) };
}

function readDayMetrics(value: unknown): DayMetrics {
  const raw = record(value);
  return {
    day: text(raw.day),
    sent: countOrZero(raw.sent),
    delivered: countOrZero(raw.delivered),
    opened: countOrZero(raw.opened),
    clicked: countOrZero(raw.clicked),
    reRegistrationCompleted: countOrZero(raw.reRegistrationCompleted),
  };
}

/** Aggregates only. A list that is missing is read as empty (a campaign-wide view has no `byCampaign` to show). */
export function parseMetrics(payload: unknown): EngagementMetrics {
  try {
    const raw = record(payload);
    const data = record(raw.data);
    const meta = isRecord(raw.meta) ? raw.meta : {};
    const optionalList = (value: unknown) =>
      value === undefined || value === null ? [] : list(value);
    return {
      totals: readTotals(data.totals),
      byChannel: optionalList(data.byChannel).map(readChannelMetrics),
      byCampaign: optionalList(data.byCampaign).map(readCampaignMetrics),
      byDay: optionalList(data.byDay)
        .map(readDayMetrics)
        .sort((a, b) => a.day.localeCompare(b.day)),
      from: nullableText(meta.from),
      to: nullableText(meta.to),
      generatedAt: nullableText(meta.generatedAt),
      timeZone: typeof meta.timeZone === 'string' && meta.timeZone !== '' ? meta.timeZone : null,
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: 'Unexpected engagement metrics response shape' });
    }
    throw error;
  }
}

/* ------------------------------ Student ------------------------------ */

export function readNotification(value: unknown): EngagementNotification {
  const raw = record(value);
  const receivedAt = text(raw.receivedAt);
  if (Number.isNaN(Date.parse(receivedAt))) throw new ShapeError();
  return {
    id: text(raw.id),
    campaignId: nullableText(raw.campaignId),
    channel: oneOf(raw.channel ?? 'IN_APP', ENGAGEMENT_CHANNELS),
    // A blank title (a message whose text is no longer available) must not fail the whole list.
    title: nullableText(raw.title)?.trim() || 'New message',
    message: nullableText(raw.message) ?? '',
    link: nullableText(raw.link),
    status: oneOf(raw.status, ENGAGEMENT_NOTIFICATION_STATUSES),
    receivedAt,
    openedAt: nullableText(raw.openedAt),
  };
}

export function parseNotificationPage(payload: unknown): EngagementNotificationPage {
  const { items, meta, page, pageSize, totalItems, totalPages } = parsePaged(
    payload,
    'engagement notifications',
    readNotification,
  );
  const reported = meta.unreadCount;
  const unreadCount =
    typeof reported === 'number' && Number.isInteger(reported) && reported >= 0
      ? reported
      : items.filter((item) => item.openedAt === null).length;
  return { items, unreadCount, page, pageSize, totalItems, totalPages };
}

export const parseOpened = (payload: unknown): OpenedNotification =>
  parseEnvelope(payload, 'opened notification', (data) => {
    const raw = record(data);
    return { link: nullableText(raw.link) };
  });

export const parsePreferences = (payload: unknown): CommunicationPreferences =>
  parseEnvelope(payload, 'communication preferences', (data) => {
    const raw = record(data);
    return { email: bool(raw.email), sms: bool(raw.sms), inApp: bool(raw.inApp) };
  });

function readReminder(value: unknown): UpcomingReminder {
  const raw = record(value);
  return {
    campaignId: text(raw.campaignId),
    campaignName: text(raw.campaignName),
    dueOn: text(raw.dueOn),
    daysBefore: count(raw.daysBefore),
    channels: list(raw.channels).map((item) => oneOf(item, ENGAGEMENT_CHANNELS)),
    status: oneOf(raw.status, REMINDER_STATUSES),
  };
}

/** The reminders in the server's order: a bare list, or `{ items }` / `{ reminders }`. */
export const parseReminders = (payload: unknown): UpcomingReminder[] =>
  parseEnvelope(payload, 'reattempt reminders', (data) => {
    const items = isRecord(data) ? (data.items ?? data.reminders) : data;
    return list(items).map(readReminder);
  });
