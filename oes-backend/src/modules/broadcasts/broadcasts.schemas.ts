import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';

import {
  BROADCAST_CHANNELS,
  BROADCAST_LIMITS,
  BROADCAST_STATUSES,
  REMINDER_LIMITS,
  SEND_MODES,
  TARGET_TYPES,
} from './broadcasts.rules.js';

/** API contract of broadcast announcements and exam reminders (docs/broadcasts-api.md). */

const statusSchema = z.enum(BROADCAST_STATUSES);
const channelSchema = z.enum(BROADCAST_CHANNELS);
const targetTypeSchema = z.enum(TARGET_TYPES);
const timestamp = z.iso.datetime().nullable();
const option = z.object({ code: z.string(), label: z.string() });
const named = z.object({ id: z.uuid(), name: z.string() });
const rate = z.number().nullable();

const distinct = (values: readonly unknown[]) => new Set(values).size === values.length;
const idList = z
  .array(z.uuid())
  .max(BROADCAST_LIMITS.targetIds)
  .refine(distinct, 'Duplicate entries')
  .default([]);
const channelList = z.array(channelSchema).min(1, 'Select at least one channel').refine(distinct, {
  error: 'Duplicate entries',
});

const targetingShape = {
  targetType: targetTypeSchema,
  schoolIds: idList,
  categoryIds: idList,
  examLevelIds: idList,
};

const contentShape = {
  title: z.string().trim().min(1, 'Required').max(BROADCAST_LIMITS.title),
  message: z
    .string()
    .max(BROADCAST_LIMITS.message)
    .refine((value) => value.trim() !== '', 'Required'),
};

/** A day and a time of day in the organization time zone. */
const scheduleShape = {
  scheduledDate: z.iso.date(),
  scheduledTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'),
};

// --- requests -----------------------------------------------------------------------------------

export const broadcastParamsSchema = z.object({ broadcastId: z.uuid() });
export const noQuerySchema = z.strictObject({});
export const noBodySchema = z.strictObject({});

export const BROADCAST_SORT_FIELDS = ['createdAt', 'scheduledAt', 'title'] as const;

export const listBroadcastsQuerySchema = paginationQuerySchema
  .extend({
    /** Title or reference. */
    q: z.string().trim().max(100).optional(),
    /** `ALL` (the default) is the same as leaving it out. */
    status: z.union([statusSchema, z.literal('ALL')]).optional(),
    channel: channelSchema.optional(),
    targetType: targetTypeSchema.optional(),
    /** Sent or scheduled (else created) on or after this day, organization time zone. */
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    sort: sortQuerySchema(BROADCAST_SORT_FIELDS, '-createdAt'),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    error: '"to" must not be before "from"',
  });
export type ListBroadcastsQuery = z.infer<typeof listBroadcastsQuerySchema>;

export const previewBodySchema = z.strictObject({ ...targetingShape, channels: channelList });
export type PreviewBody = z.infer<typeof previewBodySchema>;

export const createBroadcastBodySchema = z
  .strictObject({
    ...contentShape,
    ...targetingShape,
    channels: channelList,
    sendMode: z.enum(SEND_MODES),
    scheduledDate: scheduleShape.scheduledDate.optional(),
    scheduledTime: scheduleShape.scheduledTime.optional(),
    /** One id per form submission. Sending it again returns the first broadcast. */
    clientRequestId: z.uuid().optional(),
  })
  .superRefine((body, context) => {
    for (const field of ['scheduledDate', 'scheduledTime'] as const) {
      if (body.sendMode === 'SCHEDULED' && body[field] === undefined) {
        context.addIssue({ code: 'custom', path: [field], message: 'Required to schedule' });
      }
      if (body.sendMode === 'IMMEDIATE' && body[field] !== undefined) {
        context.addIssue({ code: 'custom', path: [field], message: 'Not used when sending now' });
      }
    }
  });
export type CreateBroadcastBody = z.infer<typeof createBroadcastBodySchema>;

/** Only a SCHEDULED broadcast can be changed; it stays scheduled. */
export const updateBroadcastBodySchema = z.strictObject({
  ...contentShape,
  ...targetingShape,
  channels: channelList,
  ...scheduleShape,
});
export type UpdateBroadcastBody = z.infer<typeof updateBroadcastBodySchema>;

export const failedDeliveriesQuerySchema = paginationQuerySchema.extend({
  channel: channelSchema.optional(),
});
export type FailedDeliveriesQuery = z.infer<typeof failedDeliveriesQuerySchema>;

export const reminderSettingsBodySchema = z
  .strictObject({
    enabled: z.boolean(),
    /** Hours before the exam starts. */
    intervalsHours: z
      .array(z.number().int().min(REMINDER_LIMITS.minHours).max(REMINDER_LIMITS.maxHours))
      .max(REMINDER_LIMITS.maxIntervals)
      .refine(distinct, 'Duplicate intervals'),
    channels: z.array(channelSchema).refine(distinct, 'Duplicate entries'),
  })
  .superRefine((body, context) => {
    if (!body.enabled) return;
    if (body.intervalsHours.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['intervalsHours'],
        message: 'Add at least one interval',
      });
    }
    if (body.channels.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['channels'],
        message: 'Select at least one channel',
      });
    }
  });
export type ReminderSettingsBody = z.infer<typeof reminderSettingsBodySchema>;

// --- responses ----------------------------------------------------------------------------------

export const targetOptionsSchema = z.object({
  targetTypes: z.array(option),
  channels: z.array(option),
  sendModes: z.array(z.enum(SEND_MODES)),
  statuses: z.array(statusSchema),
  schools: z.array(named),
  categories: z.array(named),
  examLevels: z.array(named),
  /** Scheduled dates and times are in this time zone. */
  timeZone: z.string(),
  limits: z.object({ title: z.number().int(), message: z.number().int() }),
});

export const previewSchema = z
  .object({
    /** Students who match. The students themselves are never returned. */
    totalEligible: z.number().int(),
    channels: z.array(
      z.object({
        channel: channelSchema,
        label: z.string(),
        /** Of the eligible students, how many this channel can reach. */
        eligible: z.number().int(),
        /** False when nothing can be sent on this channel now (see `issue`). */
        ready: z.boolean(),
        issue: z.string().nullable(),
      }),
    ),
    generatedAt: z.iso.datetime(),
  })
  .meta({ id: 'BroadcastAudiencePreview' });
export type PreviewDto = z.infer<typeof previewSchema>;

export const broadcastSummarySchema = z
  .object({
    broadcastId: z.uuid(),
    reference: z.string(),
    title: z.string(),
    targetType: targetTypeSchema,
    targetTypeLabel: z.string(),
    channels: z.array(channelSchema),
    sendMode: z.enum(SEND_MODES),
    scheduledAt: timestamp,
    status: statusSchema,
    /** Students. An estimate until the broadcast is processed. */
    totalRecipients: z.number().int(),
    /** Deliveries (one per student and channel) handed over, delivered and not delivered. */
    sentCount: z.number().int(),
    deliveredCount: z.number().int(),
    failedCount: z.number().int(),
    pendingCount: z.number().int(),
    createdAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    /** What the signed-in user may do with it now. */
    allowedActions: z.array(z.enum(['EDIT', 'CANCEL'])),
  })
  .meta({ id: 'BroadcastSummary' });
export type BroadcastSummaryDto = z.infer<typeof broadcastSummarySchema>;

export const broadcastSchema = broadcastSummarySchema
  .extend({
    message: z.string(),
    targets: z.object({
      schools: z.array(named),
      categories: z.array(named),
      examLevels: z.array(named),
    }),
    timeZone: z.string(),
    /** The scheduled time as a local date and time of `timeZone` (for the edit form). */
    scheduledDate: z.iso.date().nullable(),
    scheduledTime: z.string().nullable(),
    startedAt: timestamp,
    completedAt: timestamp,
    cancelledAt: timestamp,
    cancelledBy: z.string().nullable(),
    failureReason: z.string().nullable(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Broadcast' });
export type BroadcastDto = z.infer<typeof broadcastSchema>;

const channelStatisticsSchema = z.object({
  total: z.number().int(),
  queued: z.number().int(),
  sent: z.number().int(),
  delivered: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
});

export const statisticsSchema = z
  .object({
    broadcastId: z.uuid(),
    status: statusSchema,
    channels: z.array(channelSchema),
    totalRecipients: z.number().int(),
    /** False while the recipients are still being worked out. */
    recipientsResolved: z.boolean(),
    totals: z.object({
      total: z.number().int(),
      successful: z.number().int(),
      delivered: z.number().int(),
      failed: z.number().int(),
      pending: z.number().int(),
      deliveryRate: rate,
      failureRate: rate,
    }),
    /** Null for a channel the broadcast does not use. */
    email: channelStatisticsSchema.nullable(),
    sms: channelStatisticsSchema.nullable(),
    inApp: z
      .object({ created: z.number().int(), read: z.number().int(), unread: z.number().int() })
      .nullable(),
    generatedAt: z.iso.datetime(),
  })
  .meta({ id: 'BroadcastStatistics' });
export type StatisticsDto = z.infer<typeof statisticsSchema>;

export const failedDeliverySchema = z
  .object({
    id: z.uuid(),
    studentName: z.string().nullable(),
    channel: channelSchema,
    /** Masked email address or phone number. */
    recipient: z.string(),
    /** FAILED: the notification failed. SKIPPED: nothing was queued. */
    state: z.enum(['FAILED', 'SKIPPED']),
    reason: z.string(),
    /** The linked notification's own status and automatic retries, when there is one. */
    notificationStatus: z.string().nullable(),
    retryCount: z.number().int().nullable(),
    emailNotificationId: z.uuid().nullable(),
    messageNotificationId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'BroadcastFailedDelivery' });
export type FailedDeliveryDto = z.infer<typeof failedDeliverySchema>;

export const reminderSettingsSchema = z
  .object({
    enabled: z.boolean(),
    /** Longest first. */
    intervalsHours: z.array(z.number().int()),
    channels: z.array(channelSchema),
    availableChannels: z.array(option),
    limits: z.object({
      maxIntervals: z.number().int(),
      minHours: z.number().int(),
      maxHours: z.number().int(),
    }),
    updatedAt: timestamp,
    updatedBy: z.string().nullable(),
  })
  .meta({ id: 'ExamReminderSettings' });
export type ReminderSettingsDto = z.infer<typeof reminderSettingsSchema>;
