/**
 * Engagement campaigns and reminders (oes-backend docs/engagement-campaigns-api.md). Admin models
 * hold campaign settings and aggregate counts only: no student names, contacts or provider ids
 * ever appear in them.
 */

export const TRIGGER_TYPES = [
  'NEW_MATERIAL',
  'PRACTICE_REMINDER',
  'UPCOMING_REATTEMPT',
  'NO_ACTIVITY',
  'REATTEMPT_REGISTRATION_OPEN',
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const CAMPAIGN_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ENDED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const ENGAGEMENT_CHANNELS = ['EMAIL', 'SMS', 'IN_APP'] as const;
export type EngagementChannel = (typeof ENGAGEMENT_CHANNELS)[number];

export const STUDENT_STATUSES = [
  'LEVEL_1_NOT_QUALIFIED',
  'REATTEMPT_ELIGIBLE',
  'NO_RECENT_ACTIVITY',
  'UPCOMING_REATTEMPT',
] as const;
export type TargetStudentStatus = (typeof STUDENT_STATUSES)[number];

export const CADENCE_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type CadenceFrequency = (typeof CADENCE_FREQUENCIES)[number];

export const ANCHORS = ['EXAM_DATE', 'REGISTRATION_DEADLINE'] as const;
export type ReminderAnchor = (typeof ANCHORS)[number];

export const RUN_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Per trigger type: only the keys of that type are used. */
export interface TriggerConfig {
  /** NO_ACTIVITY and PRACTICE_REMINDER: days without activity; the later step is stronger. */
  inactiveDays?: number[];
  /** UPCOMING_REATTEMPT: days before the anchor date. */
  daysBefore?: number[];
  /** UPCOMING_REATTEMPT: which date the offsets count to. */
  anchor?: ReminderAnchor;
  /** NEW_MATERIAL: how far back a published material still counts. */
  lookbackHours?: number;
}

export interface CampaignTarget {
  studentStatus: TargetStudentStatus;
  categoryIds: string[];
  schoolIds: string[];
}

export interface InAppText {
  title: string;
  message: string;
}

export interface Cadence {
  frequency: CadenceFrequency;
  maxMessagesPerPeriod: number;
}

/** Results so far; null when the server did not send them. */
export interface CampaignPerformance {
  sent: number;
  delivered: number;
  opened: number;
  reRegistrationCompleted: number;
}

export interface CampaignRun {
  id: string;
  runAt: string;
  targetCount: number;
  queuedCount: number;
  skippedCount: number;
  failedCount: number;
  status: RunStatus;
  /** A fixed kind of failure, never provider text. */
  error: string | null;
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  target: CampaignTarget;
  triggerType: TriggerType;
  triggerConfig: TriggerConfig;
  channels: EngagementChannel[];
  templateEvent: string;
  inApp: InAppText | null;
  cadence: Cadence;
  cooldownHours: number;
  maxMessagesPerStudentPerPeriod: number;
  attributionDays: number | null;
  /** Calendar dates `YYYY-MM-DD` in the organization time zone. */
  startDate: string;
  endDate: string | null;
  status: CampaignStatus;
  version: number;
  createdAt: string | null;
  updatedAt: string | null;
  performance: CampaignPerformance | null;
}

export interface CampaignDetail {
  campaign: Campaign;
  /** The last runs, newest first (the server sends at most 10). */
  runs: CampaignRun[];
}

export interface CampaignPage {
  items: Campaign[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface CampaignListQuery {
  q: string;
  status: CampaignStatus | null;
  triggerType: TriggerType | null;
  page: number;
  pageSize: number;
}

/** The editable fields, as sent on create (POST) and replace (PUT). */
export interface CampaignInput {
  name: string;
  description: string;
  target: {
    studentStatus: TargetStudentStatus;
    categoryIds?: string[];
    schoolIds?: string[];
  };
  triggerType: TriggerType;
  triggerConfig: TriggerConfig;
  channels: EngagementChannel[];
  templateEvent: string;
  inApp?: InAppText;
  cadence: Cadence;
  cooldownHours: number;
  maxMessagesPerStudentPerPeriod: number;
  attributionDays?: number;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
}

export type CampaignUpdate = CampaignInput & { version: number };

export interface CodedOption {
  code: string;
  label: string;
}

export interface NamedOption {
  id: string;
  name: string;
}

export interface TriggerOption extends CodedOption {
  description: string | null;
  /** Template events the server allows for this trigger; empty means "use the default mapping". */
  templateEvents: string[];
  /** The settings a new campaign of this trigger starts from, when the server sends them. */
  defaultConfig: TriggerConfig | null;
}

export interface TemplateEventOption extends CodedOption {
  /** The trigger type the template belongs to, when the server says so. */
  triggerType: TriggerType | null;
}

export interface NumberRange {
  min: number;
  /** Null when the server states no upper limit. */
  max: number | null;
}

export interface CampaignLimits {
  nameMax: number;
  descriptionMax: number;
  inAppTitleMax: number;
  inAppMessageMax: number;
  maxMessagesPerPeriod: NumberRange;
  cooldownHoursMin: number;
  maxMessagesPerStudentMin: number;
  attributionDays: NumberRange;
  inactiveDays: NumberRange & { maxItems: number };
  daysBefore: NumberRange & { maxItems: number };
  lookbackHours: NumberRange;
}

/** The values a new campaign starts from (`defaults` of the options). */
export interface CampaignDefaults {
  cadence: Cadence;
  cooldownHours: number;
  maxMessagesPerStudentPerPeriod: number;
  attributionDays: number;
}

export interface CampaignOptions {
  triggerTypes: TriggerOption[];
  channels: CodedOption[];
  templateEvents: TemplateEventOption[];
  statuses: CodedOption[];
  frequencies: CodedOption[];
  studentStatuses: CodedOption[];
  /** Offered only when the server lists them; existing selections are always kept. */
  categories: NamedOption[];
  schools: NamedOption[];
  limits: CampaignLimits;
  defaults: CampaignDefaults | null;
  /** The organization time zone, when the server says it. */
  timeZone: string | null;
}

/* ------------------------------ Metrics ------------------------------ */

export interface EngagementCounts {
  audience: number;
  queued: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  failed: number;
  materialViews: number;
  practiceStarts: number;
  practiceCompletions: number;
  reRegistrationStarted: number;
  reRegistrationCompleted: number;
}

export interface EngagementRates {
  deliveryRate: number;
  openRate: number;
  clickRate: number;
  reRegistrationConversionRate: number;
}

export type EngagementTotals = EngagementCounts & EngagementRates;

export interface ChannelMetrics {
  channel: EngagementChannel;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  failed: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
}

export interface CampaignMetrics extends EngagementTotals {
  campaignId: string;
  name: string;
}

export interface DayMetrics {
  /** Calendar day `YYYY-MM-DD` in the organization time zone. */
  day: string;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  reRegistrationCompleted: number;
}

export interface EngagementMetrics {
  totals: EngagementTotals;
  byChannel: ChannelMetrics[];
  byCampaign: CampaignMetrics[];
  byDay: DayMetrics[];
  from: string | null;
  to: string | null;
  generatedAt: string | null;
  timeZone: string | null;
}

export interface MetricsQuery {
  campaignId: string | null;
  channel: EngagementChannel | null;
  /** Null for both: the server's default period (the last 30 days in the organization zone). */
  from: string | null;
  to: string | null;
}

/* ------------------------------ Student ------------------------------ */

export const ENGAGEMENT_NOTIFICATION_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'SENT',
  'DELIVERED',
  'OPENED',
  'CLICKED',
  'FAILED',
  'CANCELLED',
] as const;
export type EngagementNotificationStatus = (typeof ENGAGEMENT_NOTIFICATION_STATUSES)[number];

export interface EngagementNotification {
  id: string;
  campaignId: string | null;
  channel: EngagementChannel;
  title: string;
  message: string;
  /** An app path from the server, or null. Checked again before it is ever followed. */
  link: string | null;
  status: EngagementNotificationStatus;
  receivedAt: string;
  openedAt: string | null;
}

export interface EngagementNotificationPage {
  items: EngagementNotification[];
  unreadCount: number;
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface EngagementNotificationQuery {
  unreadOnly: boolean;
  page: number;
  pageSize: number;
}

export interface OpenedNotification {
  link: string | null;
}

export interface CommunicationPreferences {
  email: boolean;
  sms: boolean;
  inApp: boolean;
}

export const REMINDER_STATUSES = ['SCHEDULED', 'SENT', 'SKIPPED'] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

export interface UpcomingReminder {
  campaignId: string;
  campaignName: string;
  /** Calendar day `YYYY-MM-DD` the reminder is due. */
  dueOn: string;
  daysBefore: number;
  channels: EngagementChannel[];
  status: ReminderStatus;
}

/** The only event types the browser may report. Everything else is recorded by the server. */
export const CLIENT_EVENT_TYPES = [
  'NOTIFICATION_DISPLAYED',
  'NOTIFICATION_OPENED',
  'MATERIAL_VIEWED',
  'MATERIAL_DOWNLOADED',
  'PRACTICE_STARTED',
] as const;
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

export interface ClientEvent {
  eventType: ClientEventType;
  campaignId?: string;
  notificationId?: string;
  materialId?: string;
  practiceTestId?: string;
}
