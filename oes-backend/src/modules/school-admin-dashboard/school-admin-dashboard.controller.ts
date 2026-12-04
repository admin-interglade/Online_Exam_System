import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { SchoolAdminDashboardPermissions } from './school-admin-dashboard.permissions.js';
import {
  examsQuerySchema,
  examsSummarySchema,
  overviewQuerySchema,
  overviewSchema,
  paymentsQuerySchema,
  paymentsSummarySchema,
  performanceQuerySchema,
  performanceSummarySchema,
  rankingQuerySchema,
  rankingSchema,
  studentsQuerySchema,
  studentsSummarySchema,
  topPerformersQuerySchema,
  topPerformersSchema,
} from './school-admin-dashboard.schemas.js';
import { SchoolAdminDashboardService } from './school-admin-dashboard.service.js';

/**
 * School Admin dashboard: `/api/v1/school-admin/dashboard/*`. One endpoint per widget so a slow
 * or failing widget never blocks the others. Every route needs `school-admin-dashboard:view`
 * (School Admins only) and reads only the caller's school, taken from the session. No route
 * accepts a school id: the strict query schemas reject one with 400.
 */
export function schoolAdminDashboardController(api: ApiRouter, deps: AppDependencies): void {
  const dashboard = new SchoolAdminDashboardService({
    db: deps.db,
    timeZone: deps.config.publicSite.timeZone,
  });
  const preHandler = requireAccess({ allPermissions: [SchoolAdminDashboardPermissions.VIEW] });
  const tags = ['school-admin-dashboard'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/overview',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'The school, reporting days, filter options and which widgets are available',
        query: overviewQuerySchema,
        response: { 200: dataResponseSchema(overviewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.overview(await authenticate(request))),
  );

  api.get(
    '/students',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The school's students by account status, grade and category",
        query: studentsQuerySchema,
        response: { 200: dataResponseSchema(studentsSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.students(await authenticate(request), request.query)),
  );

  api.get(
    '/payments',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The school's payments created in a period, by status and paid / pending group",
        query: paymentsQuerySchema,
        response: { 200: dataResponseSchema(paymentsSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.payments(await authenticate(request), request.query)),
  );

  api.get(
    '/exams',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Upcoming and recently completed exams with the school’s expected participants',
        query: examsQuerySchema,
        response: { 200: dataResponseSchema(examsSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.exams(await authenticate(request), request.query)),
  );

  api.get(
    '/performance',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Attendance and pass rates of the school by exam and exam level',
        query: performanceQuerySchema,
        response: { 200: dataResponseSchema(performanceSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.performance(await authenticate(request), request.query)),
  );

  api.get(
    '/top-performers',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The school's highest-scoring students (best published result each)",
        query: topPerformersQuerySchema,
        response: { 200: dataResponseSchema(topPerformersSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await dashboard.topPerformers(await authenticate(request), request.query)),
  );

  api.get(
    '/ranking',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The school's rank among the organization's schools (aggregates only)",
        query: rankingQuerySchema,
        response: { 200: dataResponseSchema(rankingSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await dashboard.ranking(await authenticate(request), request.query)),
  );
}
