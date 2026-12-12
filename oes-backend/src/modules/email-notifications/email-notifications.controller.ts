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

import { EmailDeliveryService } from './email-delivery.service.js';
import { EmailNotificationsPermissions } from './email-notifications.permissions.js';
import {
  listNotificationsQuerySchema,
  noQuerySchema,
  notificationOptionsSchema,
  notificationParamsSchema,
  notificationSchema,
  notificationSummarySchema,
  providerEventsBodySchema,
  providerEventsResultSchema,
  studentEmailSchema,
  studentHistoryQuerySchema,
} from './email-notifications.schemas.js';
import { EmailNotificationsService } from './email-notifications.service.js';

/** Headers of the delivery webhook: hex HMAC-SHA256 of `<timestamp>.<raw body>`, Unix seconds. */
export const EMAIL_WEBHOOK_HEADERS = {
  signature: 'x-oes-signature',
  timestamp: 'x-oes-timestamp',
} as const;

export function emailDelivery(deps: AppDependencies): EmailDeliveryService {
  return new EmailDeliveryService({
    db: deps.db,
    email: deps.integrations.email,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'email-notification-delivery' }),
    maxAttempts: deps.config.email.notifications.maxAttempts,
    retryBaseSeconds: deps.config.email.notifications.retryBaseSeconds,
  });
}

const service = (deps: AppDependencies) =>
  new EmailNotificationsService({ db: deps.db, timeZone: deps.config.publicSite.timeZone });

const security = [{ sessionCookie: [] }];

/**
 * Admin email notification history: `/api/v1/admin/email-notifications/*`. Organization Admins
 * and Portal Admins with `email-notifications:read`; the organization comes from the session.
 */
export function emailNotificationsController(api: ApiRouter, deps: AppDependencies): void {
  const notifications = service(deps);
  const preHandler = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN],
    allPermissions: [EmailNotificationsPermissions.READ],
  });
  const tags = ['email-notifications'];

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Event types and delivery statuses for the history filters',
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
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Email notifications of the organization (search, filters, paged)',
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
    '/:emailNotificationId',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'One email notification with its delivery attempts and status history',
        params: notificationParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(notificationSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await notifications.get(await authenticate(request), request.params.emailNotificationId)),
  );
}

/** A student's own email history: `/api/v1/student/email-history`. */
export function studentEmailHistoryController(api: ApiRouter, deps: AppDependencies): void {
  const notifications = service(deps);

  api.get(
    '/',
    {
      preHandler: requireAccess({
        anyRole: [ROLES.STUDENT],
        allPermissions: [EmailNotificationsPermissions.READ_OWN_HISTORY],
      }),
      schema: {
        tags: ['student-email-history'],
        security,
        summary: 'Emails sent to the signed-in student (event, subject, status and dates only)',
        query: studentHistoryQuerySchema,
        response: {
          200: paginatedResponseSchema(studentEmailSchema),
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

/**
 * Delivery callbacks from the email provider: `/api/v1/webhooks/email/delivery-events`.
 */
export function emailWebhookController(api: ApiRouter, deps: AppDependencies): void {
  const delivery = emailDelivery(deps);

  // PUBLIC: called by the email provider, which has no session. It is authenticated by an HMAC
  // signature over the raw body and a timestamp (replay protection). The body is validated only
  // after the signature, so an unsigned caller learns nothing about the format.
  api.post(
    '/delivery-events',
    {
      schema: {
        tags: ['email-webhooks'],
        summary: 'Delivery, bounce and failure events from the email provider (signed)',
        description:
          'Body: { provider, events: [{ eventId, type: DELIVERED | BOUNCED | FAILED, providerMessageId, occurredAt, reason? }] }. Headers X-OES-Timestamp (Unix seconds) and X-OES-Signature (hex HMAC-SHA256 of "<timestamp>.<raw body>" with EMAIL_WEBHOOK_SECRET). Events are applied once per eventId. 409 asks the provider to send the batch again.',
        response: {
          200: dataResponseSchema(providerEventsResultSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request) => {
      const secret = deps.config.email.webhookSecret;
      if (!secret) throw new AppError('SERVICE_UNAVAILABLE');
      const header = (name: string) => {
        const value = request.headers[name];
        return typeof value === 'string' ? value : undefined;
      };
      const verification = request.rawBody
        ? verifyHmacSignature({
            secret,
            rawBody: request.rawBody,
            signature: header(EMAIL_WEBHOOK_HEADERS.signature),
            timestamp: header(EMAIL_WEBHOOK_HEADERS.timestamp),
          })
        : ({ valid: false, reason: 'missing' } as const);
      if (!verification.valid) {
        request.log.warn({ reason: verification.reason }, 'email webhook signature rejected');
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
