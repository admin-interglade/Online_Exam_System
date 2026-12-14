import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';

import {
  ANCHORS,
  CAMPAIGN_STATUSES,
  CHANNELS,
  EVENT_TYPES,
  FREQUENCIES,
  NOTIFICATION_STATUSES,
  RUN_STATUSES,
  STUDENT_STATUSES,
  TRIGGER_TYPES,
} from './engagement.rules.js';

/**
 * Request and response schemas of the engagement API (docs/engagement-campaigns-api.md). Instants
 * are UTC `Z` strings; dates are `YYYY-MM-DD` in the organization time zone. Detailed checks
 * (trigger configuration for its type, text safety, dates) live in `engagement.rules.ts` and answer
 * with `details[]` like any other validation error.
 */

const instant = z.string();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.');

export const noQuerySchema = z.strictObject({});

export const campaignParamsSchema = z.strictObject({ campaignId: z.uuid() });
export const notificationParamsSchema = z.strictObject({ id: z.uuid() });

// --- campaigns -----------------------------------------------------------------------------------

export const triggerConfigSchema = z.strictObject({
  inactiveDays: z.array(z.number()).optional(),
  daysBefore: z.array(z.number()).optional(),
  anchor: z.enum(ANCHORS).optional(),
  lookbackHours: z.number().optional(),
});

const targetSchema = z.strictObject({
  studentStatus: z.enum(STUDENT_STATUSES),
  categoryIds: z.array(z.uuid()).max(50).default([]),
  schoolIds: z.array(z.uuid()).max(200).default([]),
});

const inAppSchema = z.strictObject({ title: z.string(), message: z.string() });

const cadenceSchema = z.strictObject({
  frequency: z.enum(FREQUENCIES),
  maxMessagesPerPeriod: z.number(),
});

export const campaignBodySchema = z.strictObject({
  name: z.string(),
  description: z.string().default(''),
  target: targetSchema,
  triggerType: z.enum(TRIGGER_TYPES),
  triggerConfig: triggerConfigSchema.default({}),
  channels: z.array(z.enum(CHANNELS)).min(1).max(3),
  templateEvent: z.string().optional(),
  inApp: inAppSchema.nullish(),
  cadence: cadenceSchema.default({ frequency: 'WEEKLY', maxMessagesPerPeriod: 3 }),
  cooldownHours: z.number().default(72),
  maxMessagesPerStudentPerPeriod: z.number().default(4),
  attributionDays: z.number().default(14),
  startDate: day,
  endDate: day,
});
export type CampaignBody = z.output<typeof campaignBodySchema>;

export const campaignUpdateBodySchema = campaignBodySchema.extend({
  version: z.number().int().min(1),
});
export type CampaignUpdateBody = z.output<typeof campaignUpdateBodySchema>;

export const statusBodySchema = z.strictObject({ status: z.enum(['ACTIVE', 'PAUSED']) });

export const campaignListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(CAMPAIGN_STATUSES).optional(),
  triggerType: z.enum(TRIGGER_TYPES).optional(),
  q: z.string().trim().max(100).optional(),
});
export type CampaignListQuery = z.output<typeof campaignListQuerySchema>;

export const materialTriggerBodySchema = z.strictObject({
  materialId: z.uuid(),
  campaignId: z.uuid().optional(),
});

export const performanceSchema = z.object({
  sent: z.number().int(),
  delivered: z.number().int(),
  opened: z.number().int(),
  reRegistrationCompleted: z.number().int(),
});
export type PerformanceDto = z.output<typeof performanceSchema>;

export const campaignSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    target: z.object({
      studentStatus: z.enum(STUDENT_STATUSES),
      categoryIds: z.array(z.uuid()),
      schoolIds: z.array(z.uuid()),
    }),
    triggerType: z.enum(TRIGGER_TYPES),
    triggerConfig: triggerConfigSchema,
    channels: z.array(z.enum(CHANNELS)),
    templateEvent: z.string(),
    inApp: z.object({ title: z.string(), message: z.string() }).nullable(),
    cadence: z.object({
      frequency: z.enum(FREQUENCIES),
      maxMessagesPerPeriod: z.number().int(),
    }),
    cooldownHours: z.number().int(),
    maxMessagesPerStudentPerPeriod: z.number().int(),
    attributionDays: z.number().int(),
    startDate: day,
    endDate: day,
    status: z.enum(CAMPAIGN_STATUSES),
    version: z.number().int(),
    createdAt: instant,
    updatedAt: instant,
    createdBy: z.uuid().nullable(),
    updatedBy: z.uuid().nullable(),
  })
  .meta({ id: 'EngagementCampaign' });
export type CampaignDto = z.output<typeof campaignSchema>;

export const campaignListItemSchema = campaignSchema.extend({ performance: performanceSchema });
export type CampaignListItemDto = z.output<typeof campaignListItemSchema>;

export const runSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['SCHEDULED', 'MANUAL']),
  runAt: instant,
  finishedAt: instant.nullable(),
  targetCount: z.number().int(),
  queuedCount: z.number().int(),
  skippedCount: z.number().int(),
  failedCount: z.number().int(),
  status: z.enum(RUN_STATUSES),
  error: z.string().nullable(),
});
export type RunDto = z.output<typeof runSchema>;

export const campaignDetailSchema = campaignSchema.extend({
  performance: performanceSchema,
  runs: z.array(runSchema),
});
export type CampaignDetailDto = z.output<typeof campaignDetailSchema>;

export const materialTriggerResultSchema = z.object({
  runId: z.uuid(),
  targetCount: z.number().int(),
  queuedCount: z.number().int(),
});

export const optionsSchema = z.object({
  triggerTypes: z.array(
    z.object({
      code: z.enum(TRIGGER_TYPES),
      label: z.string(),
      description: z.string(),
      templateEvent: z.string(),
      configShape: z.record(z.string(), z.unknown()),
      defaultConfig: triggerConfigSchema,
    }),
  ),
  channels: z.array(z.object({ code: z.enum(CHANNELS), label: z.string() })),
  studentStatuses: z.array(z.object({ code: z.enum(STUDENT_STATUSES), label: z.string() })),
  templateEvents: z.array(
    z.object({ code: z.string(), label: z.string(), triggerType: z.enum(TRIGGER_TYPES) }),
  ),
  statuses: z.array(z.enum(CAMPAIGN_STATUSES)),
  frequencies: z.array(z.enum(FREQUENCIES)),
  limits: z.record(z.string(), z.unknown()),
  defaults: z.object({
    cadence: cadenceSchema,
    cooldownHours: z.number().int(),
    maxMessagesPerStudentPerPeriod: z.number().int(),
    attributionDays: z.number().int(),
  }),
});
export type OptionsDto = z.output<typeof optionsSchema>;

// --- metrics -------------------------------------------------------------------------------------

export const metricsQuerySchema = z.strictObject({
  campaignId: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  channel: z.enum(CHANNELS).optional(),
  groupBy: z.enum(['CAMPAIGN', 'CHANNEL', 'DAY']).optional(),
});
export type MetricsQuery = z.output<typeof metricsQuerySchema>;

export const metricsRefreshBodySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
});

const ratesShape = {
  deliveryRate: z.number(),
  openRate: z.number(),
  clickRate: z.number(),
};

const channelCountsShape = {
  sent: z.number().int(),
  delivered: z.number().int(),
  opened: z.number().int(),
  clicked: z.number().int(),
  failed: z.number().int(),
};

const totalsShape = {
  audience: z.number().int(),
  queued: z.number().int(),
  ...channelCountsShape,
  materialViews: z.number().int(),
  practiceStarts: z.number().int(),
  practiceCompletions: z.number().int(),
  reRegistrationStarted: z.number().int(),
  reRegistrationCompleted: z.number().int(),
  ...ratesShape,
  reRegistrationConversionRate: z.number(),
};

export const metricsSchema = z.object({
  totals: z.object(totalsShape),
  byChannel: z.array(z.object({ channel: z.enum(CHANNELS), ...channelCountsShape, ...ratesShape })),
  byCampaign: z.array(z.object({ campaignId: z.uuid(), name: z.string(), ...totalsShape })),
  byDay: z.array(
    z.object({
      day,
      sent: z.number().int(),
      delivered: z.number().int(),
      opened: z.number().int(),
      clicked: z.number().int(),
      reRegistrationCompleted: z.number().int(),
    }),
  ),
});
export type MetricsDto = z.output<typeof metricsSchema>;

export const metricsResponseSchema = z.object({
  data: metricsSchema,
  meta: z.object({ from: day, to: day, generatedAt: instant }),
});

export const metricsRefreshResultSchema = z.object({
  from: day,
  to: day,
  refreshedAt: instant,
});

// --- student -------------------------------------------------------------------------------------

export const studentNotificationsQuerySchema = paginationQuerySchema.extend({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});
export type StudentNotificationsQuery = z.output<typeof studentNotificationsQuerySchema>;

export const studentNotificationSchema = z.object({
  id: z.uuid(),
  campaignId: z.uuid(),
  channel: z.enum(CHANNELS),
  title: z.string(),
  message: z.string(),
  link: z.string().nullable(),
  status: z.enum(NOTIFICATION_STATUSES),
  receivedAt: instant,
  openedAt: instant.nullable(),
});
export type StudentNotificationDto = z.output<typeof studentNotificationSchema>;

export const studentNotificationsResponseSchema = z.object({
  data: z.array(studentNotificationSchema),
  meta: z.object({
    pagination: z.object({
      page: z.number().int(),
      pageSize: z.number().int(),
      totalItems: z.number().int(),
      totalPages: z.number().int(),
    }),
    unreadCount: z.number().int(),
  }),
});

export const openResultSchema = z.object({ link: z.string().nullable() });

export const eventBodySchema = z.strictObject({
  // Any known type parses; the service answers ENGAGEMENT_EVENT_REJECTED for the server-only ones.
  eventType: z.enum(EVENT_TYPES),
  campaignId: z.uuid().optional(),
  notificationId: z.uuid().optional(),
  materialId: z.uuid().optional(),
  practiceTestId: z.uuid().optional(),
  examId: z.uuid().optional(),
  metadata: z.record(z.string().max(40), z.union([z.string().max(60), z.number()])).optional(),
});
export type EventBody = z.output<typeof eventBodySchema>;

export const preferencesSchema = z.strictObject({
  email: z.boolean(),
  sms: z.boolean(),
  inApp: z.boolean(),
});
export type PreferencesDto = z.output<typeof preferencesSchema>;

export const reminderSchema = z.object({
  campaignId: z.uuid(),
  campaignName: z.string(),
  dueOn: day,
  daysBefore: z.number().int(),
  channels: z.array(z.enum(CHANNELS)),
  status: z.enum(['SCHEDULED', 'SENT', 'SKIPPED']),
});
export type ReminderDto = z.output<typeof reminderSchema>;
