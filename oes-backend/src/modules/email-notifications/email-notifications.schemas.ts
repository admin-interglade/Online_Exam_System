import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { isoDateTimeSchema, text } from '../../common/validation/schemas.js';

import {
  DELIVERY_STATUSES,
  EVENT_SOURCES,
  PROVIDER_EVENT_TYPES,
} from './email-notifications.rules.js';

/** API contract of email notification history (docs/email-notifications-api.md). */

const statusSchema = z.enum(DELIVERY_STATUSES);
const timestamp = z.iso.datetime().nullable();

// --- requests -----------------------------------------------------------------------------------

export const notificationParamsSchema = z.object({ emailNotificationId: z.uuid() });
export const noQuerySchema = z.strictObject({});

export const NOTIFICATION_SORT_FIELDS = ['createdAt', 'sentAt'] as const;

export const listNotificationsQuerySchema = paginationQuerySchema
  .extend({
    /** Notification reference, subject, recipient or template name. */
    q: z.string().trim().max(100).optional(),
    eventType: text(50).optional(),
    /** Part of the recipient's email address. */
    recipient: z.string().trim().max(254).optional(),
    status: statusSchema.optional(),
    /** Created on or after this day, in the organization time zone (YYYY-MM-DD). */
    from: z.iso.date().optional(),
    /** Created on or before this day. */
    to: z.iso.date().optional(),
    referenceModule: text(50).optional(),
    referenceId: text(100).optional(),
    sort: sortQuerySchema(NOTIFICATION_SORT_FIELDS, '-createdAt'),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    error: '"to" must not be before "from"',
  });
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const studentHistoryQuerySchema = paginationQuerySchema;
export type StudentHistoryQuery = z.infer<typeof studentHistoryQuerySchema>;

/**
 * Delivery callbacks in this API's own format. A provider adapter (or a small relay) translates
 * the vendor's payload into it and signs the body.
 */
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

// --- responses ----------------------------------------------------------------------------------

export const notificationSummarySchema = z
  .object({
    notificationId: z.uuid(),
    reference: z.string(),
    eventType: z.string(),
    eventLabel: z.string(),
    recipientEmail: z.string(),
    recipientName: z.string().nullable(),
    templateName: z.string(),
    templateVersion: z.number().int(),
    subject: z.string(),
    status: statusSchema,
    provider: z.string().nullable(),
    retryCount: z.number().int(),
    createdAt: z.iso.datetime(),
    sentAt: timestamp,
    deliveredAt: timestamp,
  })
  .meta({ id: 'EmailNotificationSummary' });
export type NotificationSummaryDto = z.infer<typeof notificationSummarySchema>;

export const notificationSchema = notificationSummarySchema
  .extend({
    recipientUserId: z.uuid().nullable(),
    templateId: z.uuid(),
    language: z.string(),
    providerMessageId: z.string().nullable(),
    referenceModule: z.string().nullable(),
    referenceId: z.string().nullable(),
    queuedAt: z.iso.datetime(),
    bouncedAt: timestamp,
    failedAt: timestamp,
    cancelledAt: timestamp,
    /** Attempts started, including the one in progress. */
    attemptCount: z.number().int(),
    /** When a queued email is tried next; null once it is no longer queued. */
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
  .meta({ id: 'EmailNotification' });
export type NotificationDto = z.infer<typeof notificationSchema>;

export const notificationOptionsSchema = z.object({
  eventTypes: z.array(z.object({ code: z.string(), label: z.string() })),
  statuses: z.array(statusSchema),
  timeZone: z.string(),
});

/** What a student sees of their own emails: no provider, failure or reference details. */
export const studentEmailSchema = z
  .object({
    id: z.uuid(),
    eventType: z.string(),
    eventLabel: z.string(),
    subject: z.string(),
    status: statusSchema,
    sentAt: timestamp,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'StudentEmail' });
export type StudentEmailDto = z.infer<typeof studentEmailSchema>;

export const providerEventsResultSchema = z.object({
  received: z.number().int(),
  applied: z.number().int(),
  duplicates: z.number().int(),
  ignored: z.number().int(),
  unknown: z.number().int(),
});
export type ProviderEventsResult = z.infer<typeof providerEventsResultSchema>;
