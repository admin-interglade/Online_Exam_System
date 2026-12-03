import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  ok,
  paginated,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  listNotificationsQuerySchema,
  markedAllReadSchema,
  markedReadSchema,
  notificationListSchema,
  notificationParamsSchema,
  unreadCountSchema,
} from './student-notifications.schemas.js';
import { StudentNotificationsService } from './student-notifications.service.js';

/** HTTP layer for the student notification centre: `/api/v1/student/notifications`. */
export function studentNotificationsController(api: ApiRouter, deps: AppDependencies): void {
  const service = new StudentNotificationsService(deps.db);
  const tags = ['student-notifications'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: ['notifications:read'],
  });
  const canUpdate = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: ['notifications:update'],
  });
  const personal = (response: { setHeader(name: string, value: string): unknown }) =>
    response.setHeader('Cache-Control', 'private, no-store');

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s notifications (paginated, filterable)',
        query: listNotificationsQuerySchema,
        response: { 200: notificationListSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      personal(response);
      const result = await service.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  // Declared before `/:id/...` routes so the fixed paths always win.
  api.get(
    '/unread-count',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Unread notification count for the bell',
        response: { 200: dataResponseSchema(unreadCountSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.unreadCount(await authenticate(request)));
    },
  );

  api.put(
    '/read-all',
    {
      preHandler: canUpdate,
      schema: {
        tags,
        security,
        summary: 'Mark every notification of the signed-in student as read',
        response: { 200: dataResponseSchema(markedAllReadSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.markAllRead(await authenticate(request)));
    },
  );

  api.put(
    '/:id/read',
    {
      preHandler: canUpdate,
      schema: {
        tags,
        security,
        summary: 'Mark one notification as read (idempotent; another user’s id is a 404)',
        params: notificationParamsSchema,
        response: { 200: dataResponseSchema(markedReadSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.markRead(await authenticate(request), request.params.id));
    },
  );
}
