import type { AppDependencies } from '../../app.js';
import { DashboardCache } from '../../common/cache/dashboard-cache.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { ORGANIZATION_DASHBOARD_ACCESS } from './organization-dashboard.permissions.js';
import {
  examPerformanceQuerySchema,
  examPerformanceSchema,
  overviewQuerySchema,
  overviewSchema,
  proctoringQuerySchema,
  proctoringSchema,
  registrationsQuerySchema,
  registrationsSchema,
  schoolDashboardQuerySchema,
  schoolDashboardSchema,
  schoolParamsSchema,
  summaryQuerySchema,
  summarySchema,
  topSchoolsQuerySchema,
  topSchoolsSchema,
} from './organization-dashboard.schemas.js';
import { OrganizationDashboardService } from './organization-dashboard.service.js';

/**
 * Organization Admin dashboard (ADR 0015). One endpoint per widget so a slow or failing widget
 * never blocks the others. Every route needs the ORGANIZATION_ADMIN role and
 * `organization-admin-dashboard:view`, and reads only the caller's organization (from the
 * session). Filter ids are checked against that organization; unknown query parameters are 400.
 */
export function organizationDashboardController(api: ApiRouter, deps: AppDependencies): void {
  const dashboard = new OrganizationDashboardService({
    db: deps.db,
    timeZone: deps.config.publicSite.timeZone,
  });
  const cached = new DashboardCache(
    deps.cache,
    'organization-admin',
    deps.config.cache.ttlSeconds.dashboard,
  );
  const preHandler = requireAccess(ORGANIZATION_DASHBOARD_ACCESS);
  const tags = ['organization-dashboard'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/dashboard/overview',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Organization, reporting days, filter options and widget availability',
        query: overviewQuerySchema,
        response: { 200: dataResponseSchema(overviewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.overview(await authenticate(request))),
  );

  api.get(
    '/dashboard/summary',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Schools and students (active / inactive), overall and per school',
        query: summaryQuerySchema,
        response: { 200: dataResponseSchema(summarySchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'summary', request.query, () =>
          dashboard.summary(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/dashboard/registrations',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Registration funnel (registered → paid → appeared → qualified) and trend',
        query: registrationsQuerySchema,
        response: { 200: dataResponseSchema(registrationsSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'registrations', request.query, () =>
          dashboard.registrations(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/dashboard/exam-performance',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Participation and pass rates by exam, exam level and school',
        query: examPerformanceQuerySchema,
        response: { 200: dataResponseSchema(examPerformanceSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'examPerformance', request.query, () =>
          dashboard.examPerformance(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/dashboard/top-schools',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Schools ranked by performance or participation',
        query: topSchoolsQuerySchema,
        response: { 200: dataResponseSchema(topSchoolsSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'topSchools', request.query, () =>
          dashboard.topSchools(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/dashboard/proctoring',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Proctoring incidents by severity, type and school; flagged snapshot reviews',
        query: proctoringQuerySchema,
        response: { 200: dataResponseSchema(proctoringSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'proctoring', request.query, () =>
          dashboard.proctoring(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/schools/:schoolId/dashboard',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "One school's dashboard figures (drill-down); 404 outside your organization",
        params: schoolParamsSchema,
        query: schoolDashboardQuerySchema,
        response: { 200: dataResponseSchema(schoolDashboardSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      const { schoolId } = request.params;
      return ok(
        await cached.widget(principal, 'school', { schoolId, ...request.query }, () =>
          dashboard.school(principal, schoolId, request.query),
        ),
      );
    },
  );
}
