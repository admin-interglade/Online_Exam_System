import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { parseOrThrow } from '../../common/validation/schemas.js';
import { verifyHmacSignature } from '../../integrations/webhooks/signature.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { MessageTemplatesPermissions } from '../sms-templates/index.js';

import { MessageDeliveryService } from './message-delivery.service.js';
import { MessageNotificationsPermissions } from './message-notifications.permissions.js';
import {
  channelSettingsBodySchema,
  channelSettingsSchema,
  listNotificationsQuerySchema,
  noBodySchema,
  noQuerySchema,
  notificationOptionsSchema,
  notificationParamsSchema,
  notificationSchema,
  notificationSummarySchema,
  preferencesBodySchema,
  preferencesSchema,
  providerEventsBodySchema,
  providerEventsResultSchema,
  studentHistoryOptionsSchema,
  studentHistoryQuerySchema,
  studentNotificationSchema,
  summaryQuerySchema,
  summarySchema,
  whatsappTemplateBodySchema,
  whatsappTemplateListSchema,
  whatsappTemplateParamsSchema,
  whatsappTemplateSchema,
} from './message-notifications.schemas.js';
import { MessageNotificationsService } from './message-notifications.service.js';
import { NotificationSettingsService } from './notification-settings.service.js';

/** Headers of the delivery webhook: hex HMAC-SHA256 of `<timestamp>.<raw body>`, Unix seconds. */
export const MESSAGING_WEBHOOK_HEADERS = {
  signature: 'x-oes-signature',
  timestamp: 'x-oes-timestamp',
} as const;

export function messageDelivery(deps: AppDependencies): MessageDeliveryService {
  return new MessageDeliveryService({
    db: deps.db,
    sms: deps.integrations.sms,
    whatsapp: deps.integrations.whatsapp,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'message-notification-delivery' }),
    retryBaseSeconds: deps.config.messaging.retryBaseSeconds,
  });
}

const notificationsService = (deps: AppDependencies) =>
  new MessageNotificationsService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
    manualRetryLimit: deps.config.messaging.manualRetryLimit,
  });

const settingsService = (deps: AppDependencies) =>
  new NotificationSettingsService({
    db: deps.db,
    sms: deps.integrations.sms,
    whatsapp: deps.integrations.whatsapp,
    audit: deps.audit,
    dltRequired: deps.config.messaging.dltRequired,
    whatsappAvailable: deps.config.messaging.whatsappAvailable,
    webhookConfigured: deps.config.messaging.webhookSecret !== null,
  });

const security = [{ sessionCookie: [] }];
const ADMINS = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];

/**
 * Admin SMS and WhatsApp notification dashboard and history:
 * `/api/v1/admin/message-notifications/*`. The organization comes from the session.
 */
export function messageNotificationsController(api: ApiRouter, deps: AppDependencies): void {
  const notifications = notificationsService(deps);
  const preHandler = requireAccess({
    anyRole: ADMINS,
    allPermissions: [MessageNotificationsPermissions.READ],
  });
  const tags = ['message-notifications'];

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Event types, channels, statuses and providers for the filters',
        query: noQuerySchema,
        response: {
          200: dataResponseSchema(notificationOptionsSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await notifications.options(await authenticate(request))),
  );

  api.get(
    '/summary',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Dashboard metrics: totals, rates, per channel, per status and per day',
        query: summaryQuerySchema,
        response: { 200: dataResponseSchema(summarySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await notifications.summary(await authenticate(request), request.query)),
  );

  api.get(
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'SMS and WhatsApp notifications of the organization (filters, paged)',
        query: listNotificationsQuerySchema,
        response: {
          200: paginatedResponseSchema(notificationSummarySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await notifications.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/:notificationId',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'One notification with its attempts, status history and email fallback',
        params: notificationParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(notificationSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await notifications.get(await authenticate(request), request.params.notificationId)),
  );

  api.post(
    '/:notificationId/retry',
    {
      preHandler: requireAccess({
        anyRole: [ROLES.PORTAL_ADMIN],
        allPermissions: [MessageNotificationsPermissions.RETRY],
      }),
      schema: {
        tags,
        security,
        summary: 'Queue a failed notification for one more send (not for one-time passwords)',
        params: notificationParamsSchema,
        body: noBodySchema,
        response: {
          200: dataResponseSchema(notificationSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(await notifications.retry(await authenticate(request), request.params.notificationId)),
  );
}

/** Channel configuration: `/api/v1/admin/notification-channels`. */
export function notificationChannelsController(api: ApiRouter, deps: AppDependencies): void {
  const settings = settingsService(deps);
  const tags = ['notification-channels'];

  api.get(
    '/',
    {
      preHandler: requireAccess({
        anyRole: ADMINS,
        allPermissions: [MessageNotificationsPermissions.READ_CHANNELS],
      }),
      schema: {
        tags,
        security,
        summary: 'SMS and WhatsApp configuration and webhook health (never any credential)',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(channelSettingsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await settings.channelSettings(await authenticate(request))),
  );

  api.put(
    '/',
    {
      preHandler: requireAccess({
        anyRole: [ROLES.PORTAL_ADMIN],
        allPermissions: [MessageNotificationsPermissions.MANAGE_CHANNELS],
      }),
      schema: {
        tags,
        security,
        summary: 'Change the channel switches, the SMS sender ID and the DLT entity ID',
        body: channelSettingsBodySchema,
        response: {
          200: dataResponseSchema(channelSettingsSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(await settings.updateChannelSettings(await authenticate(request), request.body)),
  );
}

/** WhatsApp templates: `/api/v1/admin/whatsapp-templates`. Portal Admin only. */
export function whatsappTemplatesController(api: ApiRouter, deps: AppDependencies): void {
  const settings = settingsService(deps);
  const tags = ['whatsapp-templates'];
  const read = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [MessageTemplatesPermissions.READ],
  });
  const manage = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [MessageTemplatesPermissions.MANAGE],
  });

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'The provider’s WhatsApp templates with approval status and event mapping',
        query: noQuerySchema,
        response: {
          200: dataResponseSchema(whatsappTemplateListSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await settings.whatsappTemplates(await authenticate(request))),
  );

  api.post(
    '/sync',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Refresh the templates and their approval status from the provider',
        body: noBodySchema,
        response: {
          200: dataResponseSchema(whatsappTemplateListSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request) => ok(await settings.syncWhatsappTemplates(await authenticate(request))),
  );

  api.patch(
    '/:templateId',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Link a template to an event, map its variables, activate or deactivate it',
        params: whatsappTemplateParamsSchema,
        body: whatsappTemplateBodySchema,
        response: {
          200: dataResponseSchema(whatsappTemplateSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(
        await settings.updateWhatsappTemplate(
          await authenticate(request),
          request.params.templateId,
          request.body,
        ),
      ),
  );
}

/** A student's own preferences: `/api/v1/student/notification-preferences`. */
export function notificationPreferencesController(api: ApiRouter, deps: AppDependencies): void {
  const settings = settingsService(deps);
  const preHandler = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: [MessageNotificationsPermissions.MANAGE_OWN_PREFERENCES],
  });
  const tags = ['student-notification-preferences'];

  api.get(
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s notification preferences and the mandatory events',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(preferencesSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await settings.preferences(await authenticate(request)));
    },
  );

  api.put(
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Save the signed-in student’s notification preferences',
        body: preferencesBodySchema,
        response: { 200: dataResponseSchema(preferencesSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await settings.updatePreferences(await authenticate(request), request.body)),
  );
}

/** A student's own notification history: `/api/v1/student/notification-history`. */
export function studentNotificationHistoryController(api: ApiRouter, deps: AppDependencies): void {
  const notifications = notificationsService(deps);
  const preHandler = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: [MessageNotificationsPermissions.READ_OWN_HISTORY],
  });
  const tags = ['student-notification-history'];

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Channels for the history filter',
        query: noQuerySchema,
        response: {
          200: dataResponseSchema(studentHistoryOptionsSchema),
          ...standardErrorResponses,
        },
      },
    },
    () => ok(notifications.ownHistoryOptions()),
  );

  api.get(
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'SMS, WhatsApp and email notifications sent to the signed-in student',
        query: studentHistoryQuerySchema,
        response: {
          200: paginatedResponseSchema(studentNotificationSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const result = await notifications.ownHistory(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );
}

/** Delivery callbacks: `/api/v1/webhooks/messaging/delivery-events`. */
export function messagingWebhookController(api: ApiRouter, deps: AppDependencies): void {
  const delivery = messageDelivery(deps);

  // PUBLIC: called by the SMS or WhatsApp provider (or a relay), which has no session. It is
  // authenticated by an HMAC signature over the raw body and a timestamp (replay protection).
  // The body is validated only after the signature.
  api.post(
    '/delivery-events',
    {
      schema: {
        tags: ['messaging-webhooks'],
        summary: 'Delivery, read and failure events from the SMS or WhatsApp provider (signed)',
        description:
          'Body: { provider, events: [{ eventId, type: DELIVERED | READ | FAILED | REJECTED | EXPIRED, providerMessageId, occurredAt, reason? }] }. Headers X-OES-Timestamp (Unix seconds) and X-OES-Signature (hex HMAC-SHA256 of "<timestamp>.<raw body>" with MESSAGING_WEBHOOK_SECRET). Events are applied once per eventId. 409 asks the provider to send the batch again.',
        response: {
          200: dataResponseSchema(providerEventsResultSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request) => {
      const secret = deps.config.messaging.webhookSecret;
      if (!secret) throw new AppError('SERVICE_UNAVAILABLE');
      const header = (name: string) => {
        const value = request.headers[name];
        return typeof value === 'string' ? value : undefined;
      };
      const verification = request.rawBody
        ? verifyHmacSignature({
            secret,
            rawBody: request.rawBody,
            signature: header(MESSAGING_WEBHOOK_HEADERS.signature),
            timestamp: header(MESSAGING_WEBHOOK_HEADERS.timestamp),
          })
        : ({ valid: false, reason: 'missing' } as const);
      if (!verification.valid) {
        request.log.warn({ reason: verification.reason }, 'messaging webhook signature rejected');
        throw AppError.unauthenticated();
      }
      const body = parseOrThrow(providerEventsBodySchema, request.body, 'body');
      const { result, retry } = await delivery.applyProviderEvents(body);
      if (retry) {
        throw AppError.conflict(
          'An event names a message that is not recorded yet. Send the batch again shortly.',
        );
      }
      return ok(result);
    },
  );
}
