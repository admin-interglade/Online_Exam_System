import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { BroadcastProcessor } from './broadcast-processor.js';
import { BroadcastsPermissions } from './broadcasts.permissions.js';
import {
  broadcastParamsSchema,
  broadcastSchema,
  broadcastSummarySchema,
  createBroadcastBodySchema,
  failedDeliveriesQuerySchema,
  failedDeliverySchema,
  listBroadcastsQuerySchema,
  noBodySchema,
  noQuerySchema,
  previewBodySchema,
  previewSchema,
  reminderSettingsBodySchema,
  reminderSettingsSchema,
  statisticsSchema,
  targetOptionsSchema,
  updateBroadcastBodySchema,
} from './broadcasts.schemas.js';
import { BroadcastsService } from './broadcasts.service.js';
import { ExamRemindersService } from './exam-reminders.js';

export function broadcastProcessor(deps: AppDependencies): BroadcastProcessor {
  return new BroadcastProcessor({
    db: deps.db,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'broadcast-processing' }),
    smsMaxAttempts: deps.config.messaging.maxAttempts,
  });
}

export function examReminders(deps: AppDependencies): ExamRemindersService {
  return new ExamRemindersService({
    db: deps.db,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'exam-reminders' }),
    timeZone: deps.config.publicSite.timeZone,
    smsMaxAttempts: deps.config.messaging.maxAttempts,
  });
}

const security = [{ sessionCookie: [] }];

/** Broadcast announcements: `/api/v1/admin/broadcasts/*`. Portal Admin only. */
export function broadcastsController(api: ApiRouter, deps: AppDependencies): void {
  const broadcasts = new BroadcastsService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  });
  const read = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [BroadcastsPermissions.READ],
  });
  const manage = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [BroadcastsPermissions.MANAGE],
  });
  const tags = ['broadcasts'];

  api.get(
    '/target-options',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Schools, categories, exam levels, channels and the time zone for the form',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(targetOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await broadcasts.targetOptions(await authenticate(request))),
  );

  api.post(
    '/preview',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'How many students an audience matches, per channel (counts only)',
        body: previewBodySchema,
        response: { 200: dataResponseSchema(previewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await broadcasts.preview(await authenticate(request), request.body)),
  );

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Broadcasts of the organization (search, filters, paged)',
        query: listBroadcastsQuerySchema,
        response: {
          200: paginatedResponseSchema(broadcastSummarySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await broadcasts.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.post(
    '/',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Send a broadcast now (PROCESSING) or schedule it (SCHEDULED)',
        body: createBroadcastBodySchema,
        response: {
          200: dataResponseSchema(broadcastSchema),
          201: dataResponseSchema(broadcastSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request, response) => {
      const result = await broadcasts.create(await authenticate(request), request.body);
      // A repeated submit (same clientRequestId) answers 200 with the first broadcast.
      response.status(result.created ? 201 : 200);
      return ok(result.broadcast);
    },
  );

  api.get(
    '/:broadcastId',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'One broadcast with its audience, schedule, status and counts',
        params: broadcastParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(broadcastSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await broadcasts.get(await authenticate(request), request.params.broadcastId)),
  );

  api.put(
    '/:broadcastId',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Change a scheduled broadcast that has not started',
        params: broadcastParamsSchema,
        body: updateBroadcastBodySchema,
        response: {
          200: dataResponseSchema(broadcastSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(
        await broadcasts.update(
          await authenticate(request),
          request.params.broadcastId,
          request.body,
        ),
      ),
  );

  api.post(
    '/:broadcastId/cancel',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Cancel a scheduled broadcast before processing starts',
        params: broadcastParamsSchema,
        body: noBodySchema,
        response: {
          200: dataResponseSchema(broadcastSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(await broadcasts.cancel(await authenticate(request), request.params.broadcastId)),
  );

  api.get(
    '/:broadcastId/statistics',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Delivery statistics: totals, rates and per-channel counts',
        params: broadcastParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(statisticsSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await broadcasts.statistics(await authenticate(request), request.params.broadcastId)),
  );

  api.get(
    '/:broadcastId/failed-deliveries',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Deliveries that failed or were not sent, with the reason (masked contacts)',
        params: broadcastParamsSchema,
        query: failedDeliveriesQuerySchema,
        response: {
          200: paginatedResponseSchema(failedDeliverySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await broadcasts.failedDeliveries(
        await authenticate(request),
        request.params.broadcastId,
        request.query,
      );
      return paginated(result.items, result.pagination);
    },
  );
}

/** Exam reminder configuration: `/api/v1/admin/exam-reminders/settings`. Portal Admin only. */
export function examRemindersController(api: ApiRouter, deps: AppDependencies): void {
  const reminders = examReminders(deps);
  const tags = ['exam-reminders'];

  api.get(
    '/settings',
    {
      preHandler: requireAccess({
        anyRole: [ROLES.PORTAL_ADMIN],
        allPermissions: [BroadcastsPermissions.READ],
      }),
      schema: {
        tags,
        security,
        summary: 'Automatic exam reminder intervals and channels',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(reminderSettingsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await reminders.settings(await authenticate(request))),
  );

  api.put(
    '/settings',
    {
      preHandler: requireAccess({
        anyRole: [ROLES.PORTAL_ADMIN],
        allPermissions: [BroadcastsPermissions.MANAGE],
      }),
      schema: {
        tags,
        security,
        summary: 'Change the automatic exam reminder intervals and channels',
        body: reminderSettingsBodySchema,
        response: { 200: dataResponseSchema(reminderSettingsSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await reminders.updateSettings(await authenticate(request), request.body)),
  );
}
