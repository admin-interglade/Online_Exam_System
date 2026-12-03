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

import { ChangeRequestsService } from './change-requests.service.js';
import {
  ownChangeRequestSchema,
  submitChangeRequestBodySchema,
} from './student-management.schemas.js';

/**
 * Students' own profile change requests (ADR 0010): `/api/v1/student/profile-change-requests`.
 * Self scope: the student id always comes from the session, never from the request.
 */
export function ownChangeRequestsController(api: ApiRouter, deps: AppDependencies): void {
  const requests = new ChangeRequestsService({
    db: deps.db,
    audit: deps.audit,
    config: deps.config,
  });
  const tags = ['students'];
  const security = [{ sessionCookie: [] }];
  const studentsOnly = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: ['students:read'],
  });

  api.get(
    '/',
    {
      preHandler: studentsOnly,
      schema: {
        tags,
        security,
        summary: 'My profile change requests (newest first)',
        response: {
          200: dataResponseSchema(ownChangeRequestSchema.array()),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await requests.listOwn(await authenticate(request))),
  );

  api.post(
    '/',
    {
      preHandler: studentsOnly,
      schema: {
        tags,
        security,
        summary: 'Ask for a correction of my date of birth, grade or school',
        body: submitChangeRequestBodySchema,
        response: {
          201: dataResponseSchema(ownChangeRequestSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const created = await requests.submit(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );
}
