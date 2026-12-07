import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { isoDateTimeSchema, text } from '../../common/validation/schemas.js';
import { WHATSAPP_APPROVAL_STATUSES } from '../../integrations/whatsapp/whatsapp-provider.js';

import {
  EVENT_SOURCES,
  FALLBACK_STATUSES,
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  PROVIDER_EVENT_TYPES,
} from './message-notifications.rules.js';

/** API contract of SMS and WhatsApp notifications (docs/messaging-api.md). */

const statusSchema = z.enum(MESSAGE_STATUSES);
const channelSchema = z.enum(MESSAGE_CHANNELS);
const timestamp = z.iso.datetime().nullable();
const option = z.object({ code: z.string(), label: z.string() });

export const noQuerySchema = z.strictObject({});
export const noBodySchema = z.strictObject({});

// --- history and dashboard: requests ------------------------------------------------------------

export const notificationParamsSchema = z.object({ notificationId: z.uuid() });

const filterFields = {
  eventType: text(50).optional(),
  channel: channelSchema.optional(),
  status: statusSchema.optional(),
  provider: text(50).optional(),
  /** A user id, or digits of the recipient's phone number. */
  recipient: z.string().trim().max(50).optional(),
  /** Created on or after this day, in the organization time zone (YYYY-MM-DD). */
  from: z.iso.date().optional(),
  /** Created on or before this day. */
  to: z.iso.date().optional(),
};
const ordered = (query: { from?: string | undefined; to?: string | undefined }) =>
  !query.from || !query.to || query.from <= query.to;
const orderedError = { path: ['to'], error: '"to" must not be before "from"' };

export const NOTIFICATION_SORT_FIELDS = ['createdAt', 'sentAt'] as const;

export const listNotificationsQuerySchema = paginationQuerySchema
  .extend({
    /** Notification reference, template name, provider message id or recipient name. */
    q: z.string().trim().max(100).optional(),
    ...filterFields,
    sort: sortQuerySchema(NOTIFICATION_SORT_FIELDS, '-createdAt'),
  })
  .refine(ordered, orderedError);
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const summaryQuerySchema = z.strictObject(filterFields).refine(ordered, orderedError);
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

export const providerEventsBodySchema = z.strictObject({
  provider: z.string().regex(/^[a-z0-9][a-z0-9-]{0,49}$/),
  events: z
    .array(
      z.strictObject({
        /** The provider's unique event id: the de-duplication key. */
        eventId: text(200),
        type: z.enum(PROVIDER_EVENT_TYPES),
        providerMessageId: text(200),
        occurredAt: isoDateTimeSchema,
        reason: z.string().trim().max(300).optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type ProviderEventsBody = z.infer<typeof providerEventsBodySchema>;

export const providerEventsResultSchema = z.object({
  received: z.number().int(),
  applied: z.number().int(),
  duplicates: z.number().int(),
  ignored: z.number().int(),
  unknown: z.number().int(),
});
export type ProviderEventsResult = z.infer<typeof providerEventsResultSchema>;

// --- history and dashboard: responses -----------------------------------------------------------

const fallbackSchema = z.object({
  status: z.enum(FALLBACK_STATUSES),
  /** The fallback email, when one was queued. Opens in the email notification history. */
  emailNotificationId: z.uuid().nullable(),
  emailReference: z.string().nullable(),
  /** The email's own delivery status. */
  emailStatus: z.string().nullable(),
  /** Why no email was queued, when it was needed but not possible. */
  detail: z.string().nullable(),
});

export const notificationSummarySchema = z
  .object({
    notificationId: z.uuid(),
    reference: z.string(),
    eventType: z.string(),
    eventLabel: z.string(),
    channel: channelSchema,
    /** Always masked: only the last four digits. */
    recipientPhone: z.string(),
    templateName: z.string(),
    templateVersion: z.number().int().nullable(),
    provider: z.string().nullable(),
    providerMessageId: z.string().nullable(),
    status: statusSchema,
    createdAt: z.iso.datetime(),
    sentAt: timestamp,
    deliveredAt: timestamp,
    retryCount: z.number().int(),
    failureReason: z.string().nullable(),
    fallback: fallbackSchema,
    /** What the signed-in user may do with this message now. */
    allowedActions: z.array(z.enum(['RETRY'])),
  })
  .meta({ id: 'MessageNotificationSummary' });
export type NotificationSummaryDto = z.infer<typeof notificationSummarySchema>;

export const notificationSchema = notificationSummarySchema
  .extend({
    recipientUserId: z.uuid().nullable(),
    recipientName: z.string().nullable(),
    language: z.string(),
    description: z.string(),
    /** The event's values are secret (a one-time password); they are never stored after sending. */
    sensitive: z.boolean(),
    referenceModule: z.string().nullable(),
    referenceId: z.string().nullable(),
    queuedAt: z.iso.datetime(),
    readAt: timestamp,
    failedAt: timestamp,
    expiresAt: timestamp,
    attemptCount: z.number().int(),
    manualRetryCount: z.number().int(),
    nextAttemptAt: timestamp,
    failure: z.object({ code: z.string(), reason: z.string() }).nullable(),
    /** Oldest first. */
    attempts: z.array(
      z.object({
        attemptNumber: z.number().int(),
        outcome: z.enum(['SENT', 'FAILED']),
        provider: z.string().nullable(),
        providerMessageId: z.string().nullable(),
        errorCode: z.string().nullable(),
        errorMessage: z.string().nullable(),
        startedAt: z.iso.datetime(),
        finishedAt: z.iso.datetime(),
      }),
    ),
    /** Every status change, oldest first. */
    statusHistory: z.array(
      z.object({
        fromStatus: statusSchema.nullable(),
        toStatus: statusSchema,
        source: z.enum(EVENT_SOURCES),
        detail: z.string().nullable(),
        occurredAt: z.iso.datetime(),
      }),
    ),
  })
  .meta({ id: 'MessageNotification' });
export type NotificationDto = z.infer<typeof notificationSchema>;

export const notificationOptionsSchema = z.object({
  eventTypes: z.array(option),
  channels: z.array(option),
  statuses: z.array(statusSchema),
  providers: z.array(z.string()),
  fallbackStatuses: z.array(z.enum(FALLBACK_STATUSES)),
  timeZone: z.string(),
  /** Whether this user may re-queue failed messages at all. */
  canRetry: z.boolean(),
});

const rateSchema = z.number().nullable();

export const summarySchema = z
  .object({
    range: z.object({ from: z.iso.date(), to: z.iso.date(), timeZone: z.string() }),
    totals: z.object({
      total: z.number().int(),
      smsSent: z.number().int(),
      whatsappSent: z.number().int(),
      delivered: z.number().int(),
      failed: z.number().int(),
      pending: z.number().int(),
      /** Delivered (or read) as a percentage of the messages no longer queued; null for none. */
      successRate: rateSchema,
      failureRate: rateSchema,
      /** Failed messages an administrator can still re-queue. */
      needsReview: z.number().int(),
    }),
    byChannel: z.array(
      z.object({
        channel: channelSchema,
        label: z.string(),
        total: z.number().int(),
        sent: z.number().int(),
        delivered: z.number().int(),
        failed: z.number().int(),
        pending: z.number().int(),
        successRate: rateSchema,
      }),
    ),
    /** Every status, including those with no messages. */
    byStatus: z.array(z.object({ status: statusSchema, count: z.number().int() })),
    /** One entry per day of the range, oldest first. */
    daily: z.array(
      z.object({
        date: z.iso.date(),
        total: z.number().int(),
        delivered: z.number().int(),
        failed: z.number().int(),
        pending: z.number().int(),
      }),
    ),
  })
  .meta({ id: 'MessageNotificationSummaryMetrics' });
export type SummaryDto = z.infer<typeof summarySchema>;

// --- channel configuration ----------------------------------------------------------------------

export const SENDER_ID_PATTERN = /^[A-Za-z0-9]{3,11}$/;
export const DLT_ENTITY_ID_PATTERN = /^[0-9]{6,25}$/;

const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

/** Only these fields can be changed. Provider credentials are deployment secrets, not API data. */
export const channelSettingsBodySchema = z.strictObject({
  sms: z.strictObject({
    enabled: z.boolean(),
    senderId: z.preprocess(
      blankToNull,
      z.string().trim().regex(SENDER_ID_PATTERN, 'Use 3 to 11 letters or digits').nullable(),
    ),
    dltEntityId: z.preprocess(
      blankToNull,
      z.string().trim().regex(DLT_ENTITY_ID_PATTERN, 'Use 6 to 25 digits').nullable(),
    ),
  }),
  whatsapp: z.strictObject({ enabled: z.boolean() }),
});
export type ChannelSettingsBody = z.infer<typeof channelSettingsBodySchema>;

export const DLT_STATUSES = ['NOT_REQUIRED', 'CONFIGURED', 'INCOMPLETE'] as const;
export const WEBHOOK_HEALTH = ['NOT_CONFIGURED', 'WAITING', 'HEALTHY', 'STALE'] as const;

export const channelSettingsSchema = z
  .object({
    sms: z.object({
      enabled: z.boolean(),
      provider: z.string(),
      senderId: z.string().nullable(),
      dltEntityId: z.string().nullable(),
      dltRequired: z.boolean(),
      dltStatus: z.enum(DLT_STATUSES),
      activeTemplateCount: z.number().int(),
    }),
    whatsapp: z.object({
      /** Whether this deployment has a WhatsApp integration. When false nothing can be enabled. */
      available: z.boolean(),
      enabled: z.boolean(),
      provider: z.string().nullable(),
      approvedTemplateCount: z.number().int(),
      activeTemplateCount: z.number().int(),
    }),
    webhook: z.object({
      status: z.enum(WEBHOOK_HEALTH),
      lastReceivedAt: timestamp,
      lastProvider: z.string().nullable(),
    }),
    updatedAt: timestamp,
    updatedBy: z.string().nullable(),
    /** Whether the signed-in user may change the configuration. */
    canManage: z.boolean(),
  })
  .meta({ id: 'NotificationChannelSettings' });
export type ChannelSettingsDto = z.infer<typeof channelSettingsSchema>;

// --- WhatsApp templates -------------------------------------------------------------------------

export const whatsappTemplateParamsSchema = z.object({ templateId: z.uuid() });

export const whatsappTemplateBodySchema = z.strictObject({
  /** The event this template is used for; null removes the link. */
  eventType: text(50).nullable(),
  /** The event placeholder for each template variable `{{1}}`, `{{2}}` … in order. */
  variables: z.array(text(50)).max(20),
  isActive: z.boolean(),
});
export type WhatsappTemplateBody = z.infer<typeof whatsappTemplateBodySchema>;

export const whatsappTemplateSchema = z
  .object({
    templateId: z.uuid(),
    templateName: z.string(),
    language: z.string(),
    languageLabel: z.string(),
    body: z.string(),
    variableCount: z.number().int(),
    /** Reported by the provider. This API never sets it. */
    approvalStatus: z.enum(WHATSAPP_APPROVAL_STATUSES),
    /** False when the provider no longer lists the template. */
    listedByProvider: z.boolean(),
    eventType: z.string().nullable(),
    eventLabel: z.string().nullable(),
    variables: z.array(z.string()),
    isActive: z.boolean(),
    /** Why the template cannot be activated now; empty when it can. */
    activationBlockers: z.array(z.string()),
    syncedAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'WhatsAppTemplate' });
export type WhatsappTemplateDto = z.infer<typeof whatsappTemplateSchema>;

export const whatsappTemplateListSchema = z.object({
  available: z.boolean(),
  enabled: z.boolean(),
  provider: z.string().nullable(),
  lastSyncedAt: timestamp,
  canManage: z.boolean(),
  templates: z.array(whatsappTemplateSchema),
  /** The events a template can be linked to, with the placeholders each supplies. */
  eventTypes: z.array(
    z.object({
      code: z.string(),
      label: z.string(),
      placeholders: z.array(
        z.object({ name: z.string(), description: z.string(), required: z.boolean() }),
      ),
    }),
  ),
});
export type WhatsappTemplateListDto = z.infer<typeof whatsappTemplateListSchema>;

// --- student preferences and history ------------------------------------------------------------

export const preferencesBodySchema = z.strictObject({
  sms: z.boolean(),
  whatsapp: z.boolean(),
  email: z.boolean(),
  promotional: z.boolean(),
});
export type PreferencesBody = z.infer<typeof preferencesBodySchema>;

export const preferencesSchema = z
  .object({
    preferences: preferencesBodySchema,
    /** Always sent, whatever the preferences say. Shown separately; cannot be changed. */
    mandatory: z.array(z.object({ code: z.string(), label: z.string(), description: z.string() })),
    /** Channels the organization does not use now. A preference for them is kept. */
    unavailableChannels: z.array(z.enum(['SMS', 'WHATSAPP'])),
    updatedAt: timestamp,
  })
  .meta({ id: 'NotificationPreferences' });
export type PreferencesDto = z.infer<typeof preferencesSchema>;

export const HISTORY_CHANNELS = ['SMS', 'WHATSAPP', 'EMAIL'] as const;
/** Statuses of every channel: BOUNCED, PROCESSING and CANCELLED are reported for emails only. */
export const HISTORY_STATUSES = [
  ...MESSAGE_STATUSES,
  'BOUNCED',
  'PROCESSING',
  'CANCELLED',
] as const;

export const studentHistoryQuerySchema = paginationQuerySchema
  .extend({
    channel: z.enum(HISTORY_CHANNELS).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine(ordered, orderedError);
export type StudentHistoryQuery = z.infer<typeof studentHistoryQuerySchema>;

/** What a student sees of their own notifications: nothing about providers or failures. */
export const studentNotificationSchema = z
  .object({
    id: z.uuid(),
    eventType: z.string(),
    eventLabel: z.string(),
    channel: z.enum(HISTORY_CHANNELS),
    /** Masked phone number or email address. */
    recipient: z.string(),
    status: z.enum(HISTORY_STATUSES),
    description: z.string(),
    sentAt: timestamp,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'StudentNotificationHistoryItem' });
export type StudentNotificationDto = z.infer<typeof studentNotificationSchema>;

export const studentHistoryOptionsSchema = z.object({
  channels: z.array(option),
  timeZone: z.string(),
});
