import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  deadLetterDetailSchema,
  deadLetterListQuerySchema,
  deadLetterParamsSchema,
  deadLetterSummarySchema,
  handleDeadLetterBodySchema,
  queueOverviewSchema,
} from './queue-operations.schemas.js';
import { QueueOperationsService } from './queue-operations.service.js';

const ADMIN = [ROLES.ORGANIZATION_ADMIN];

/**
 * Queue operations: `/api/v1/admin/queues` (docs/message-queue.md). Organization Admins with
 * `queues:read` see queue health and their organization's dead letters; `queues:manage` replays or
 * resolves them, each audited with the operator's reason.
 */
export function queueOperationsController(api: ApiRouter, deps: AppDependencies): void {
  const service = new QueueOperationsService({
    db: deps.db,
    queue: deps.queue,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'queue-operations' }),
  });
  const tags = ['queues'];
  const security = [{ sessionCookie: [] }];
  const read = requireAccess({ allPermissions: ['queues:read'], anyRole: ADMIN });
  const manage = requireAccess({
    allPermissions: ['queues:read', 'queues:manage'],
    anyRole: ADMIN,
  });

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Depth, oldest message, dead letters and alerts of every queue, and the outbox',
        response: { 200: dataResponseSchema(queueOverviewSchema), ...standardErrorResponses },
      },
    },
    async () => ok(await service.overview()),
  );

  api.get(
    '/dead-letters',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: "The organization's dead-lettered messages (OPEN by default), newest first",
        query: deadLetterListQuerySchema,
        response: {
          200: paginatedResponseSchema(deadLetterSummarySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const page = await service.list(await authenticate(request), request.query);
      return paginated(page.items, page.meta);
    },
  );

  api.get(
    '/dead-letters/:deadLetterId',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'One dead letter with its diagnostics and the original message',
        params: deadLetterParamsSchema,
        response: { 200: dataResponseSchema(deadLetterDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await service.detail(await authenticate(request), request.params.deadLetterId)),
  );

  api.post(
    '/dead-letters/:deadLetterId/replay',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Publish the message again to its queue (audited; once per dead letter)',
        params: deadLetterParamsSchema,
        body: handleDeadLetterBodySchema,
        response: { 200: dataResponseSchema(deadLetterDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.replay(
          await authenticate(request),
          request.params.deadLetterId,
          request.body.reason,
        ),
      ),
  );

  api.post(
    '/dead-letters/:deadLetterId/resolve',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Close the dead letter without replaying it (audited)',
        params: deadLetterParamsSchema,
        body: handleDeadLetterBodySchema,
        response: { 200: dataResponseSchema(deadLetterDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.resolve(
          await authenticate(request),
          request.params.deadLetterId,
          request.body.reason,
        ),
      ),
  );
}
