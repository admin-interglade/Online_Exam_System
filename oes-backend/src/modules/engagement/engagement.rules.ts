/**
 * Pure rules of the engagement campaigns (docs/engagement-campaigns-api.md): vocabulary, campaign
 * validation, calendar days in the organization time zone, cooldown and period caps, the reminder
 * offsets, rate maths and the forward-only status merge. No I/O lives here.
 */

// --- vocabulary ----------------------------------------------------------------------------------

export const TRIGGER_TYPES = [
  'NEW_MATERIAL',
  'PRACTICE_REMINDER',
  'UPCOMING_REATTEMPT',
  'NO_ACTIVITY',
  'REATTEMPT_REGISTRATION_OPEN',
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const STUDENT_STATUSES = [
  'LEVEL_1_NOT_QUALIFIED',
  'REATTEMPT_ELIGIBLE',
  'NO_RECENT_ACTIVITY',
  'UPCOMING_REATTEMPT',
] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

export const CHANNELS = ['EMAIL', 'SMS', 'IN_APP'] as const;
export type Channel = (typeof CHANNELS)[number];

export const CAMPAIGN_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ENDED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const ANCHORS = ['EXAM_DATE', 'REGISTRATION_DEADLINE'] as const;
export type Anchor = (typeof ANCHORS)[number];

export const NOTIFICATION_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'SENT',
  'DELIVERED',
  'OPENED',
  'CLICKED',
  'FAILED',
  'CANCELLED',
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const RUN_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const EVENT_TYPES = [
  'NOTIFICATION_DISPLAYED',
  'NOTIFICATION_OPENED',
  'MATERIAL_VIEWED',
  'MATERIAL_DOWNLOADED',
  'PRACTICE_STARTED',
  'PRACTICE_COMPLETED',
  'REREGISTRATION_STARTED',
  'REREGISTRATION_COMPLETED',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** The only event types a client may report. The rest are recorded from the sources of truth. */
export const CLIENT_EVENT_TYPES = [
  'NOTIFICATION_DISPLAYED',
  'NOTIFICATION_OPENED',
  'MATERIAL_VIEWED',
  'MATERIAL_DOWNLOADED',
  'PRACTICE_STARTED',
] as const satisfies readonly EventType[];
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

export function isClientEventType(value: string): value is ClientEventType {
  return (CLIENT_EVENT_TYPES as readonly string[]).includes(value);
}

export const PROVIDER_REF_TYPES = ['EMAIL', 'MESSAGE', 'IN_APP'] as const;
export type ProviderRefType = (typeof PROVIDER_REF_TYPES)[number];

export const LIMITS = {
  nameMax: 120,
  descriptionMax: 500,
  inAppTitleMax: 120,
  inAppMessageMax: 500,
  maxMessagesPerPeriod: { min: 1, max: 20 },
  cooldownHoursMin: 1,
  cooldownHoursDefault: 72,
  maxMessagesPerStudentPerPeriodMin: 1,
  maxMessagesPerStudentPerPeriodDefault: 4,
  attributionDays: { min: 1, max: 60, default: 14 },
  inactiveDays: { min: 1, max: 365, maxItems: 5 },
  daysBefore: { min: 0, max: 365, maxItems: 10 },
  lookbackHours: { min: 1, max: 720, default: 24 },
  metricsMaxDays: 366,
  categoryIdsMax: 50,
  schoolIdsMax: 200,
} as const;

export const DEFAULT_CADENCE = { frequency: 'WEEKLY' as Frequency, maxMessagesPerPeriod: 3 };

/** The email/SMS event whose template each trigger sends. */
export const TEMPLATE_EVENT_BY_TRIGGER: Readonly<Record<TriggerType, string>> = {
  NEW_MATERIAL: 'ENGAGEMENT_NEW_MATERIAL',
  PRACTICE_REMINDER: 'ENGAGEMENT_PRACTICE_REMINDER',
  NO_ACTIVITY: 'ENGAGEMENT_NO_ACTIVITY',
  UPCOMING_REATTEMPT: 'ENGAGEMENT_REATTEMPT_UPCOMING',
  REATTEMPT_REGISTRATION_OPEN: 'ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN',
};

export const TRIGGER_LABELS: Readonly<Record<TriggerType, string>> = {
  NEW_MATERIAL: 'New study material',
  PRACTICE_REMINDER: 'Practice reminder',
  UPCOMING_REATTEMPT: 'Upcoming re-attempt',
  NO_ACTIVITY: 'No recent activity',
  REATTEMPT_REGISTRATION_OPEN: 'Re-attempt registration open',
};

export const TRIGGER_DESCRIPTIONS: Readonly<Record<TriggerType, string>> = {
  NEW_MATERIAL: 'Announce newly published study materials the student is allowed to see.',
  PRACTICE_REMINDER:
    'Remind students to practise after a number of days without study activity (the later step is the stronger reminder).',
  UPCOMING_REATTEMPT:
    'Count down to the next re-attempt: send on the configured number of days before the registration deadline or exam date.',
  NO_ACTIVITY:
    'Nudge students with no study activity for a number of days (the later step is the stronger reminder).',
  REATTEMPT_REGISTRATION_OPEN:
    'Tell an eligible student once when registration opens for the next re-attempt.',
};

export const STUDENT_STATUS_LABELS: Readonly<Record<StudentStatus, string>> = {
  LEVEL_1_NOT_QUALIFIED: 'Level 1 not qualified',
  REATTEMPT_ELIGIBLE: 'Eligible for a re-attempt',
  NO_RECENT_ACTIVITY: 'No recent study activity',
  UPCOMING_REATTEMPT: 'Re-attempt coming up',
};

export const CHANNEL_LABELS: Readonly<Record<Channel, string>> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  IN_APP: 'In-app',
};

/** For `NO_RECENT_ACTIVITY` as the audience: no study activity for at least this many days. */
export const NO_RECENT_ACTIVITY_DAYS = 7;

// --- campaign validation -------------------------------------------------------------------------

export interface TriggerConfig {
  inactiveDays?: number[];
  daysBefore?: number[];
  anchor?: Anchor;
  lookbackHours?: number;
}

export interface CampaignInput {
  name: string;
  description: string;
  target: { studentStatus: StudentStatus; categoryIds: string[]; schoolIds: string[] };
  triggerType: TriggerType;
  triggerConfig: TriggerConfig;
  channels: Channel[];
  templateEvent: string;
  inApp: { title: string; message: string } | null;
  cadence: { frequency: Frequency; maxMessagesPerPeriod: number };
  cooldownHours: number;
  maxMessagesPerStudentPerPeriod: number;
  attributionDays: number;
  startDate: string;
  endDate: string;
}

export interface Issue {
  readonly field: string;
  readonly issue: string;
}

/** HTML-ish characters and control characters never belong in campaign text. */
// eslint-disable-next-line no-control-regex -- the point is to refuse control characters
const FORBIDDEN_TEXT = /[<>]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const URL_LIKE = /(?:https?:\/\/|ftp:\/\/|www\.|\/\/[a-z0-9-]+\.[a-z]{2,})/i;

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Plain text only: no markup, no control characters, no URLs. Returns the problem or null. */
export function campaignTextIssue(value: string): string | null {
  if (FORBIDDEN_TEXT.test(value)) return 'Use plain text only, without HTML or special characters.';
  if (URL_LIKE.test(value)) return 'Links are not allowed in campaign text.';
  return null;
}

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year = 0, month = 0, day = 0] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function sortedUniqueIntegers(values: readonly number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

/**
 * The trigger configuration in canonical form (lists sorted, defaults filled), or the problems
 * with it. Each trigger accepts only its own keys.
 */
export function canonicalTriggerConfig(
  type: TriggerType,
  raw: TriggerConfig,
): { config: TriggerConfig; issues: Issue[] } {
  const issues: Issue[] = [];
  const field = (name: string) => `triggerConfig.${name}`;
  const allowed: Record<TriggerType, readonly (keyof TriggerConfig)[]> = {
    NO_ACTIVITY: ['inactiveDays'],
    PRACTICE_REMINDER: ['inactiveDays'],
    UPCOMING_REATTEMPT: ['daysBefore', 'anchor'],
    NEW_MATERIAL: ['lookbackHours'],
    REATTEMPT_REGISTRATION_OPEN: [],
  };
  for (const key of Object.keys(raw) as (keyof TriggerConfig)[]) {
    if (raw[key] !== undefined && !allowed[type].includes(key)) {
      issues.push({ field: field(key), issue: `Not used by the ${type} trigger.` });
    }
  }
  const config: TriggerConfig = {};

  if (type === 'NO_ACTIVITY' || type === 'PRACTICE_REMINDER') {
    const days = raw.inactiveDays;
    const { min, max, maxItems } = LIMITS.inactiveDays;
    if (!days || days.length === 0) {
      issues.push({ field: field('inactiveDays'), issue: 'List at least one number of days.' });
    } else if (days.length > maxItems) {
      issues.push({
        field: field('inactiveDays'),
        issue: `Use at most ${String(maxItems)} steps.`,
      });
    } else if (days.some((value) => !Number.isInteger(value) || value < min || value > max)) {
      issues.push({
        field: field('inactiveDays'),
        issue: `Each value must be a whole number from ${String(min)} to ${String(max)}.`,
      });
    } else if (new Set(days).size !== days.length) {
      issues.push({ field: field('inactiveDays'), issue: 'Values must be different.' });
    } else {
      config.inactiveDays = sortedUniqueIntegers(days);
    }
  }

  if (type === 'UPCOMING_REATTEMPT') {
    const days = raw.daysBefore;
    const { min, max, maxItems } = LIMITS.daysBefore;
    if (!days || days.length === 0) {
      issues.push({ field: field('daysBefore'), issue: 'List at least one number of days.' });
    } else if (days.length > maxItems) {
      issues.push({
        field: field('daysBefore'),
        issue: `Use at most ${String(maxItems)} offsets.`,
      });
    } else if (days.some((value) => !Number.isInteger(value) || value < min || value > max)) {
      issues.push({
        field: field('daysBefore'),
        issue: `Each value must be a whole number from ${String(min)} to ${String(max)}.`,
      });
    } else if (new Set(days).size !== days.length) {
      issues.push({ field: field('daysBefore'), issue: 'Values must be different.' });
    } else {
      // Largest first: the order the countdown happens in.
      config.daysBefore = sortedUniqueIntegers(days).reverse();
    }
    config.anchor = raw.anchor ?? 'REGISTRATION_DEADLINE';
  }

  if (type === 'NEW_MATERIAL') {
    const { min, max, default: fallback } = LIMITS.lookbackHours;
    const hours = raw.lookbackHours ?? fallback;
    if (!Number.isInteger(hours) || hours < min || hours > max) {
      issues.push({
        field: field('lookbackHours'),
        issue: `Must be a whole number from ${String(min)} to ${String(max)}.`,
      });
    } else {
      config.lookbackHours = hours;
    }
  }
  return { config, issues };
}

/**
 * Everything the request schema cannot check on its own: the trigger configuration for the type,
 * the template event for the trigger, in-app text when IN_APP is chosen, text safety, dates.
 * Returns the canonical campaign (or the issues).
 */
export function validateCampaign(
  input: Omit<CampaignInput, 'triggerConfig' | 'templateEvent' | 'cadence' | 'inApp'> & {
    triggerConfig: TriggerConfig;
    templateEvent?: string | undefined;
    cadence: CampaignInput['cadence'];
    inApp?: { title: string; message: string } | null | undefined;
  },
): { campaign: CampaignInput | null; issues: Issue[] } {
  const issues: Issue[] = [];
  const name = normalizeText(input.name);
  const description = normalizeText(input.description);
  if (name.length === 0) issues.push({ field: 'name', issue: 'Enter a name.' });
  else if (name.length > LIMITS.nameMax) {
    issues.push({ field: 'name', issue: `Use at most ${String(LIMITS.nameMax)} characters.` });
  } else {
    const problem = campaignTextIssue(name);
    if (problem) issues.push({ field: 'name', issue: problem });
  }
  if (description.length > LIMITS.descriptionMax) {
    issues.push({
      field: 'description',
      issue: `Use at most ${String(LIMITS.descriptionMax)} characters.`,
    });
  } else {
    const problem = campaignTextIssue(description);
    if (problem) issues.push({ field: 'description', issue: problem });
  }

  const { config, issues: configIssues } = canonicalTriggerConfig(
    input.triggerType,
    input.triggerConfig,
  );
  issues.push(...configIssues);

  const expectedEvent = TEMPLATE_EVENT_BY_TRIGGER[input.triggerType];
  const templateEvent = input.templateEvent ?? expectedEvent;
  if (templateEvent !== expectedEvent) {
    issues.push({
      field: 'templateEvent',
      issue: `The ${input.triggerType} trigger sends ${expectedEvent}.`,
    });
  }

  const channels = CHANNELS.filter((channel) => input.channels.includes(channel));
  if (channels.length === 0) {
    issues.push({ field: 'channels', issue: 'Choose at least one channel.' });
  }

  let inApp: CampaignInput['inApp'] = null;
  if (channels.includes('IN_APP')) {
    const title = normalizeText(input.inApp?.title ?? '');
    const message = normalizeText(input.inApp?.message ?? '');
    if (title.length === 0 || title.length > LIMITS.inAppTitleMax) {
      issues.push({
        field: 'inApp.title',
        issue: `Enter a title of at most ${String(LIMITS.inAppTitleMax)} characters.`,
      });
    }
    if (message.length === 0 || message.length > LIMITS.inAppMessageMax) {
      issues.push({
        field: 'inApp.message',
        issue: `Enter a message of at most ${String(LIMITS.inAppMessageMax)} characters.`,
      });
    }
    for (const [key, value] of [
      ['inApp.title', title],
      ['inApp.message', message],
    ] as const) {
      const problem = campaignTextIssue(value);
      if (problem) issues.push({ field: key, issue: problem });
    }
    inApp = { title, message };
  }

  const { frequency, maxMessagesPerPeriod } = input.cadence;
  const cap = LIMITS.maxMessagesPerPeriod;
  if (
    !Number.isInteger(maxMessagesPerPeriod) ||
    maxMessagesPerPeriod < cap.min ||
    maxMessagesPerPeriod > cap.max
  ) {
    issues.push({
      field: 'cadence.maxMessagesPerPeriod',
      issue: `Must be a whole number from ${String(cap.min)} to ${String(cap.max)}.`,
    });
  }
  if (!Number.isInteger(input.cooldownHours) || input.cooldownHours < LIMITS.cooldownHoursMin) {
    issues.push({ field: 'cooldownHours', issue: 'Must be a whole number of at least 1.' });
  }
  if (
    !Number.isInteger(input.maxMessagesPerStudentPerPeriod) ||
    input.maxMessagesPerStudentPerPeriod < LIMITS.maxMessagesPerStudentPerPeriodMin
  ) {
    issues.push({
      field: 'maxMessagesPerStudentPerPeriod',
      issue: 'Must be a whole number of at least 1.',
    });
  }
  const attribution = LIMITS.attributionDays;
  if (
    !Number.isInteger(input.attributionDays) ||
    input.attributionDays < attribution.min ||
    input.attributionDays > attribution.max
  ) {
    issues.push({
      field: 'attributionDays',
      issue: `Must be a whole number from ${String(attribution.min)} to ${String(attribution.max)}.`,
    });
  }

  if (!isCalendarDate(input.startDate)) {
    issues.push({ field: 'startDate', issue: 'Enter a valid date (YYYY-MM-DD).' });
  }
  if (!isCalendarDate(input.endDate)) {
    issues.push({ field: 'endDate', issue: 'Enter a valid date (YYYY-MM-DD).' });
  } else if (isCalendarDate(input.startDate) && input.endDate < input.startDate) {
    issues.push({ field: 'endDate', issue: 'The end date cannot be before the start date.' });
  }

  if (issues.length > 0) return { campaign: null, issues };
  return {
    campaign: {
      name,
      description,
      target: {
        studentStatus: input.target.studentStatus,
        categoryIds: [...new Set(input.target.categoryIds)],
        schoolIds: [...new Set(input.target.schoolIds)],
      },
      triggerType: input.triggerType,
      triggerConfig: config,
      channels,
      templateEvent,
      inApp,
      cadence: { frequency, maxMessagesPerPeriod },
      cooldownHours: input.cooldownHours,
      maxMessagesPerStudentPerPeriod: input.maxMessagesPerStudentPerPeriod,
      attributionDays: input.attributionDays,
      startDate: input.startDate,
      endDate: input.endDate,
    },
    issues,
  };
}

/** Whether a campaign can be (re)activated today, with the first problem if not. */
export function activationIssue(
  campaign: Pick<CampaignInput, 'channels' | 'inApp' | 'endDate' | 'triggerType' | 'triggerConfig'>,
  today: string,
): string | null {
  if (campaign.endDate < today) return 'The end date has passed. Move it to today or later first.';
  if (campaign.channels.length === 0) return 'Choose at least one channel.';
  if (campaign.channels.includes('IN_APP') && !campaign.inApp) {
    return 'Add the in-app title and message.';
  }
  const { issues } = canonicalTriggerConfig(campaign.triggerType, campaign.triggerConfig);
  return issues[0]?.issue ?? null;
}

/** DRAFT, ACTIVE and PAUSED campaigns can be switched; an ENDED one only by extending its dates. */
export function statusChangeAllowed(from: CampaignStatus, to: 'ACTIVE' | 'PAUSED'): boolean {
  if (from === to) return true;
  if (to === 'PAUSED') return from === 'ACTIVE';
  return true;
}

/** Whether `today` lies within the campaign's dates (inclusive), in the organization time zone. */
export function withinCampaignWindow(today: string, startDate: string, endDate: string): boolean {
  return today >= startDate && today <= endDate;
}

// --- calendar days in the organization time zone -------------------------------------------------

/** The calendar day (`YYYY-MM-DD`) of an instant in a time zone. */
export function dayInZone(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

function dayParts(day: string): [number, number, number] {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  return [year, month, date];
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const [fromYear, fromMonth, fromDate] = dayParts(from);
  const [toYear, toMonth, toDate] = dayParts(to);
  return Math.round(
    (Date.UTC(toYear, toMonth - 1, toDate) - Date.UTC(fromYear, fromMonth - 1, fromDate)) /
      86_400_000,
  );
}

export function addDays(day: string, days: number): string {
  const [year, month, date] = dayParts(day);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

function zoneOffsetMs(instant: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(
    values.year ?? 0,
    (values.month ?? 1) - 1,
    values.day ?? 1,
    values.hour ?? 0,
    values.minute ?? 0,
    values.second ?? 0,
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a calendar day starts in a time zone. */
export function startOfDayInZone(day: string, timeZone: string): Date {
  const [year, month, date] = dayParts(day);
  const guess = Date.UTC(year, month - 1, date);
  const first = guess - zoneOffsetMs(new Date(guess), timeZone);
  // A second pass settles days on which the offset changes (daylight saving time).
  return new Date(guess - zoneOffsetMs(new Date(first), timeZone));
}

/** Calendar days from today to a date in the organization time zone (0 = today). */
export function daysUntil(target: Date, now: Date, timeZone: string): number {
  return daysBetween(dayInZone(now, timeZone), dayInZone(target, timeZone));
}

/** When the current day, ISO week (Monday first) or month began. */
export function periodStart(frequency: Frequency, now: Date, timeZone: string): Date {
  const today = dayInZone(now, timeZone);
  if (frequency === 'DAILY') return startOfDayInZone(today, timeZone);
  const [year, month, date] = dayParts(today);
  if (frequency === 'MONTHLY') {
    return startOfDayInZone(`${String(year)}-${String(month).padStart(2, '0')}-01`, timeZone);
  }
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return startOfDayInZone(addDays(today, -((weekday + 6) % 7)), timeZone);
}

// --- cooldown, caps, offsets ---------------------------------------------------------------------

export type SendBlocker = 'COOLDOWN' | 'CAMPAIGN_CAP' | 'PERIOD_CAP';

export interface SendFacts {
  readonly now: Date;
  /** The latest non-failed message of this campaign to the student. */
  readonly lastQueuedAt: Date | null;
  readonly cooldownHours: number;
  /** Messages of this campaign to the student in the current period. */
  readonly campaignMessagesInPeriod: number;
  readonly campaignMax: number;
  /** Messages of every campaign to the student in the current period. */
  readonly studentMessagesInPeriod: number;
  readonly studentMax: number;
}

export function cooldownActive(
  lastQueuedAt: Date | null,
  cooldownHours: number,
  now: Date,
): boolean {
  if (!lastQueuedAt) return false;
  return now.getTime() - lastQueuedAt.getTime() < cooldownHours * 3_600_000;
}

/** Why a message must not go out now, or null. The first reason wins. */
export function sendBlocker(facts: SendFacts): SendBlocker | null {
  if (cooldownActive(facts.lastQueuedAt, facts.cooldownHours, facts.now)) return 'COOLDOWN';
  if (facts.campaignMessagesInPeriod >= facts.campaignMax) return 'CAMPAIGN_CAP';
  if (facts.studentMessagesInPeriod >= facts.studentMax) return 'PERIOD_CAP';
  return null;
}

/**
 * The countdown offset to send for a cycle: of the offsets already reached (the cycle is `daysLeft`
 * days away, offset >= daysLeft) only the latest one counts, so a job that was down catches up
 * once and never replays the older ones. Null when nothing is due or it was sent.
 */
export function offsetToSend(
  offsets: readonly number[],
  daysLeft: number,
  sent: ReadonlySet<number>,
): number | null {
  if (daysLeft < 0) return null;
  const reached = offsets.filter((offset) => offset >= daysLeft);
  if (reached.length === 0) return null;
  const latest = Math.min(...reached);
  return sent.has(latest) ? null : latest;
}

/**
 * The reminder step due for a student: the highest step whose number of inactive days is reached
 * (the later step is the stronger reminder). Null when none is reached or it was already sent for
 * this stretch of inactivity. `thresholds` are sorted ascending; the result is a step index.
 */
export function reminderStepDue(
  thresholds: readonly number[],
  inactiveDays: number,
  sent: ReadonlySet<number>,
): number | null {
  let due: number | null = null;
  for (const [index, threshold] of thresholds.entries()) {
    if (inactiveDays >= threshold) due = index;
  }
  return due === null || sent.has(due) ? null : due;
}

/** The calendar day a reminder for a countdown offset is due, given the anchor day. */
export function dueDay(anchorDay: string, offset: number): string {
  return addDays(anchorDay, -offset);
}

/** The day the countdown counts to: the registration deadline or exam date, falling back to the exam. */
export function anchorInstant(
  anchor: Anchor,
  cycle: { startsAt: Date; registrationClosesAt: Date | null },
): Date {
  return anchor === 'REGISTRATION_DEADLINE' && cycle.registrationClosesAt
    ? cycle.registrationClosesAt
    : cycle.startsAt;
}

// --- keys and links ------------------------------------------------------------------------------

export function materialSubjectKey(materialId: string): string {
  return `material:${materialId}`;
}

export function cycleSubjectKey(examId: string, offset: number): string {
  return `cycle:${examId}:${String(offset)}`;
}

export function registrationOpenSubjectKey(examId: string): string {
  return `open:${examId}`;
}

export function stepSubjectKey(step: number, lastActivityDay: string): string {
  return `step:${String(step)}:${lastActivityDay}`;
}

/** One message (all its channels): the unit the period caps count. */
export function messageKey(campaignId: string, studentId: string, subjectKey: string): string {
  return `engagement:${campaignId}:${studentId}:${subjectKey}`;
}

/** `engagement:{campaignId}:{studentId}:{channel}:{subjectKey}` */
export function idempotencyKey(
  campaignId: string,
  studentId: string,
  channel: Channel,
  subjectKey: string,
): string {
  return `engagement:${campaignId}:${studentId}:${channel}:${subjectKey}`;
}

/** The offsets already sent, read back from the subject keys of a cycle's messages. */
export function sentOffsets(subjectKeys: readonly string[], examId: string): Set<number> {
  const prefix = `cycle:${examId}:`;
  const offsets = new Set<number>();
  for (const key of subjectKeys) {
    if (key.startsWith(prefix)) {
      const value = Number(key.slice(prefix.length));
      if (Number.isInteger(value)) offsets.add(value);
    }
  }
  return offsets;
}

export function sentSteps(subjectKeys: readonly string[], lastActivityDay: string): Set<number> {
  const steps = new Set<number>();
  for (const key of subjectKeys) {
    const match = /^step:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(key);
    if (match && match[2] === lastActivityDay) steps.add(Number(match[1]));
  }
  return steps;
}

/** The in-app screen a message opens. Always an app path, never built from user input. */
export function linkFor(
  type: TriggerType,
  subject: { materialId?: string | null | undefined },
): string {
  switch (type) {
    case 'NEW_MATERIAL':
      return subject.materialId
        ? `/app/student/study-materials/${encodeURIComponent(subject.materialId)}`
        : '/app/student/study-materials';
    case 'PRACTICE_REMINDER':
      return '/app/student/improvement-plan';
    case 'NO_ACTIVITY':
      return '/app/student/study-materials';
    case 'UPCOMING_REATTEMPT':
    case 'REATTEMPT_REGISTRATION_OPEN':
      return '/app/student/reattempt';
  }
}

/** The underlying in-app notification category of each trigger (existing categories). */
export function notificationCategoryFor(
  type: TriggerType,
): 'STUDY_MATERIAL' | 'IMPROVEMENT_PLAN' | 'REATTEMPT_REMINDER' {
  switch (type) {
    case 'NEW_MATERIAL':
      return 'STUDY_MATERIAL';
    case 'PRACTICE_REMINDER':
    case 'NO_ACTIVITY':
      return 'IMPROVEMENT_PLAN';
    case 'UPCOMING_REATTEMPT':
    case 'REATTEMPT_REGISTRATION_OPEN':
      return 'REATTEMPT_REMINDER';
  }
}

// --- preferences ---------------------------------------------------------------------------------

export interface EngagementPreferences {
  readonly email: boolean;
  readonly sms: boolean;
  readonly promotional: boolean;
  readonly inApp: boolean;
}

/** What applies until a student saves their own choice: optional messages follow the existing defaults. */
export const DEFAULT_ENGAGEMENT_PREFERENCES: EngagementPreferences = {
  email: true,
  sms: true,
  promotional: false,
  inApp: true,
};

/**
 * Engagement is optional. Email needs the email switch; SMS needs the SMS switch and the
 * promotional opt-in (the existing rule for optional SMS); in-app needs the in-app switch.
 * Mandatory messages (OTP, payment, security) never come through here.
 */
export function channelAllowed(channel: Channel, preferences: EngagementPreferences): boolean {
  if (channel === 'EMAIL') return preferences.email;
  if (channel === 'SMS') return preferences.sms && preferences.promotional;
  return preferences.inApp;
}

// --- rates ---------------------------------------------------------------------------------------

/** A percentage with two decimals; 0 when there is nothing to divide by. */
export function rate(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 10_000) / 100;
}

export interface ChannelCounts {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  failed: number;
}

export function channelRates(channel: Channel | 'ALL', counts: ChannelCounts) {
  return {
    deliveryRate: rate(counts.delivered, counts.sent),
    // Opens are tracked for email only (and in-app opens are not an "open rate").
    openRate: channel === 'EMAIL' ? rate(counts.opened, counts.delivered) : 0,
    clickRate: rate(counts.clicked, counts.delivered),
  };
}

// --- delivery status -----------------------------------------------------------------------------

const PROGRESS: Readonly<
  Record<'QUEUED' | 'PROCESSING' | 'SENT' | 'DELIVERED' | 'OPENED' | 'CLICKED', number>
> = { QUEUED: 0, PROCESSING: 1, SENT: 2, DELIVERED: 3, OPENED: 4, CLICKED: 5 };

function progressOf(status: NotificationStatus): number {
  return isTerminalStatus(status) ? -1 : PROGRESS[status];
}

export function isTerminalStatus(status: NotificationStatus): status is 'FAILED' | 'CANCELLED' {
  return status === 'FAILED' || status === 'CANCELLED';
}

/**
 * The status after an update from the underlying queue: it only moves forward
 * (QUEUED < PROCESSING < SENT < DELIVERED < OPENED < CLICKED). FAILED and CANCELLED are final and
 * win over any progress that was not final yet.
 */
export function mergeStatus(
  current: NotificationStatus,
  incoming: NotificationStatus,
): NotificationStatus {
  if (isTerminalStatus(current)) return current;
  if (isTerminalStatus(incoming)) return incoming;
  return progressOf(incoming) > progressOf(current) ? incoming : current;
}

export interface MappedStatus {
  readonly status: NotificationStatus;
  /** Fixed wording kind. Never the provider's own text. */
  readonly failureReason: string | null;
}

export const FAILURE_REASONS = {
  DELIVERY_FAILED: 'DELIVERY_FAILED',
  BOUNCED: 'BOUNCED',
  EXPIRED: 'EXPIRED',
  REJECTED: 'REJECTED',
  NOT_ELIGIBLE: 'NOT_ELIGIBLE',
  CAMPAIGN_INACTIVE: 'CAMPAIGN_INACTIVE',
} as const;

/** The engagement status of an email's delivery status. */
export function mapEmailStatus(status: string): MappedStatus | null {
  switch (status) {
    case 'QUEUED':
    case 'PROCESSING':
    case 'SENT':
    case 'DELIVERED':
      return { status, failureReason: null };
    case 'BOUNCED':
      return { status: 'FAILED', failureReason: FAILURE_REASONS.BOUNCED };
    case 'FAILED':
      return { status: 'FAILED', failureReason: FAILURE_REASONS.DELIVERY_FAILED };
    case 'CANCELLED':
      return { status: 'CANCELLED', failureReason: null };
    default:
      return null;
  }
}

/** The engagement status of an SMS / WhatsApp message status. */
export function mapMessageStatus(status: string): MappedStatus | null {
  switch (status) {
    case 'QUEUED':
    case 'SENT':
    case 'DELIVERED':
      return { status, failureReason: null };
    case 'READ':
      return { status: 'OPENED', failureReason: null };
    case 'FAILED':
      return { status: 'FAILED', failureReason: FAILURE_REASONS.DELIVERY_FAILED };
    case 'EXPIRED':
      return { status: 'FAILED', failureReason: FAILURE_REASONS.EXPIRED };
    case 'REJECTED':
      return { status: 'FAILED', failureReason: FAILURE_REASONS.REJECTED };
    default:
      return null;
  }
}

// --- client events -------------------------------------------------------------------------------

/** The subject a client event is about, for deduplication. */
export function eventSubjectKey(event: {
  notificationId?: string | null | undefined;
  campaignId?: string | null | undefined;
  materialId?: string | null | undefined;
  practiceTestId?: string | null | undefined;
  examId?: string | null | undefined;
}): string {
  return [
    event.notificationId ?? '',
    event.campaignId ?? '',
    event.materialId ?? '',
    event.practiceTestId ?? '',
    event.examId ?? '',
  ].join('|');
}

/** Metadata keys a client may send (small, no personal data). */
export const METADATA_KEYS = ['source', 'position', 'surface'] as const;

export function cleanMetadata(raw: Record<string, unknown> | undefined): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!raw) return clean;
  for (const key of METADATA_KEYS) {
    const value = raw[key];
    if (typeof value === 'string' && value.length > 0 && value.length <= 40) {
      if (/^[A-Za-z0-9_.:-]+$/.test(value)) clean[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      clean[key] = String(Math.trunc(value));
    }
  }
  return clean;
}
