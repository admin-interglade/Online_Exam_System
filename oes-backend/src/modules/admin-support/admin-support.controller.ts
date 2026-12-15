import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import { AdminSupportRepository } from './admin-support.repository.js';
import {
  attemptParamsSchema,
  studentAttemptsSchema,
  studentParamsSchema,
  timelineQuerySchema,
  timelineSchema,
} from './admin-support.schemas.js';
import { AdminSupportService } from './admin-support.service.js';

const security = [{ sessionCookie: [] }];
const tags = ['admin-support'];

/**
 * `/api/v1/admin/support` (docs/admin-support-api.md): read-only lookups for support staff. The
 * route needs `support:read`; the service then applies the organization/school scope and the
 * School Admin switch, and audits every call. Responses are never cached.
 */
export function adminSupportController(api: ApiRouter, deps: AppDependencies): void {
  const service = new AdminSupportService(deps, new AdminSupportRepository(deps.db));
  const canRead = requireAccess({ allPermissions: ['support:read'] });
  // Per account, after authentication: support staff share an office network address.
  const limit = createRateLimiter({
    windowMs: 60_000,
    max: deps.config.support.rateLimitPerMinute,
    key: (request) => request.principal?.userId,
  });

  api.get(
    '/students/:studentId/attempts',
    {
      preHandler: [canRead, limit],
      schema: {
        tags,
        security,
        summary: "A student's exam attempts (support lookup)",
        description:
          'Returns the student (initials, school, category) and up to 100 attempts, newest first. 404 STUDENT_NOT_FOUND for an unknown or out-of-scope student.',
        params: studentParamsSchema,
        response: { 200: dataResponseSchema(studentAttemptsSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.studentAttempts(await authenticate(request), request.params.studentId),
      );
    },
  );

  api.get(
    '/attempts/:attemptId/timeline',
    {
      preHandler: [canRead, limit],
      schema: {
        tags,
        security,
        summary: "One attempt's event timeline (support lookup)",
        description:
          'Events oldest first, one page at a time (page, limit up to 200), filtered by from, to and eventType. Only allow-listed, sanitized metadata. 404 ATTEMPT_NOT_FOUND for an unknown or out-of-scope attempt.',
        params: attemptParamsSchema,
        query: timelineQuerySchema,
        response: { 200: dataResponseSchema(timelineSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.timeline(
          await authenticate(request),
          request.params.attemptId,
          request.query,
        ),
      );
    },
  );
}
