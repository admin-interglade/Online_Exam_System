import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { StudentDashboardPermissions } from './student-dashboard.permissions.js';
import { studentDashboardSchema } from './student-dashboard.schemas.js';
import { StudentDashboardService } from './student-dashboard.service.js';

/** HTTP layer for R18: `GET /api/v1/student/dashboard`. */
export function studentDashboardController(api: ApiRouter, deps: AppDependencies): void {
  const service = new StudentDashboardService(
    deps.db,
    deps.tenantSettings,
    deps.config.publicSite.timeZone,
    undefined,
    { cache: deps.cache, ttlSeconds: deps.config.cache.ttlSeconds.leaderboard },
  );

  api.get(
    '/',
    {
      // Student role AND permission: the role keeps admins out even if a permission is mis-granted.
      preHandler: requireAccess({
        anyRole: [ROLES.STUDENT],
        allPermissions: [StudentDashboardPermissions.VIEW],
      }),
      schema: {
        tags: ['student-dashboard'],
        security: [{ sessionCookie: [] }],
        summary: 'R18: consolidated dashboard of the signed-in student (no student id is accepted)',
        response: { 200: dataResponseSchema(studentDashboardSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      // Personal and fast-changing: never cache it in shared caches.
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.getDashboard(await authenticate(request)));
    },
  );
}
