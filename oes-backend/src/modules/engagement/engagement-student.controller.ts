import { z } from 'zod';

import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import {
  eventBodySchema,
  noQuerySchema,
  notificationParamsSchema,
  openResultSchema,
  preferencesSchema,
  reminderSchema,
  studentNotificationsQuerySchema,
  studentNotificationsResponseSchema,
} from './engagement.schemas.js';
import { EngagementPermissions, engagementStudent } from './engagement.wiring.js';

const tags = ['engagement'];
const security = [{ sessionCookie: [] }];

/**
 * The student's engagement endpoints under `/api/v1/student` (docs/engagement-campaigns-api.md):
 * engagement notifications, activity events, communication preferences and the re-attempt
 * reminders. The student is always the session's user; nothing is cached by the browser.
 */
export function engagementStudentController(api: ApiRouter, deps: AppDependencies): void {
  const service = engagementStudent(deps);
  const guard = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: [EngagementPermissions.USE],
  });
  // Per account, after authentication: students of one school share a network address.
  const eventLimit = createRateLimiter({
    ...deps.config.engagement.eventsRateLimit,
    key: (request) => request.principal?.userId,
  });
  const noStore = (response: { setHeader(name: string, value: string): unknown }) =>
    response.setHeader('Cache-Control', 'private, no-store');

  api.get(
    '/engagement/notifications',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'The student’s in-app engagement notifications',
        description: '`meta.unreadCount` counts every unread one, whatever the page.',
        query: studentNotificationsQuerySchema,
        response: { 200: studentNotificationsResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      noStore(response);
      const result = await service.notifications(await authenticate(request), request.query);
      return {
        data: result.items,
        meta: { pagination: result.pagination, unreadCount: result.unreadCount },
      };
    },
  );

  api.post(
    '/engagement/notifications/:id/open',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Mark a notification opened (idempotent) and get the link to open',
        params: notificationParamsSchema,
        response: { 200: dataResponseSchema(openResultSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.open(await authenticate(request), request.params.id));
    },
  );

  api.post(
    '/engagement/events',
    {
      preHandler: [guard, eventLimit],
      schema: {
        tags,
        security,
        summary: 'Report an activity (client-reportable types only)',
        description:
          '204. Only NOTIFICATION_DISPLAYED, NOTIFICATION_OPENED, MATERIAL_VIEWED, MATERIAL_DOWNLOADED and PRACTICE_STARTED; any other type is 400 ENGAGEMENT_EVENT_REJECTED. The referenced notification, campaign and material must belong to something the student received (else 404).',
        body: eventBodySchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      await service.recordEvent(await authenticate(request), request.body);
      response.status(204);
      return undefined;
    },
  );

  api.get(
    '/communication-preferences',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'The student’s switches for optional engagement messages',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(preferencesSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.preferences(await authenticate(request)));
    },
  );

  api.put(
    '/communication-preferences',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Save the switches (all three required)',
        description:
          'Exam, payment and security messages are always sent: these switches only affect optional engagement messages.',
        body: preferencesSchema,
        response: { 200: dataResponseSchema(preferencesSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.savePreferences(await authenticate(request), request.body));
    },
  );

  api.get(
    '/exams/level-1/reattempt/reminders',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Upcoming reminders for the next eligible re-attempt (empty when not eligible)',
        query: noQuerySchema,
        response: {
          200: dataResponseSchema(z.array(reminderSchema)),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.reminders(await authenticate(request)));
    },
  );
}
