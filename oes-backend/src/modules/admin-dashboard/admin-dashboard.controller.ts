import type { AppDependencies } from '../../app.js';
import { DashboardCache } from '../../common/cache/dashboard-cache.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { AdminDashboardPermissions } from './admin-dashboard.permissions.js';
import {
  dashboardOverviewSchema,
  examsSummaryQuerySchema,
  examsSummarySchema,
  paymentsSummarySchema,
  periodQuerySchema,
  proctoringSummarySchema,
  registrationsSummarySchema,
  studentsSummaryQuerySchema,
  studentsSummarySchema,
} from './admin-dashboard.schemas.js';
import { AdminDashboardService } from './admin-dashboard.service.js';

/**
 * Portal Admin dashboard: `/api/v1/admin/dashboard/*`. One endpoint per widget so a slow or
 * failing widget never blocks the others. Every route needs `portal-admin-dashboard:view`
 * (Portal Admins only) and reads only the caller's organization.
 */
export function adminDashboardController(api: ApiRouter, deps: AppDependencies): void {
  const dashboard = new AdminDashboardService({
    db: deps.db,
    timeZone: deps.config.publicSite.timeZone,
  });
  const cached = new DashboardCache(
    deps.cache,
    'portal-admin',
    deps.config.cache.ttlSeconds.dashboard,
  );
  const guard = requireAccess({ allPermissions: [AdminDashboardPermissions.VIEW] });
  const tags = ['admin-dashboard'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/overview',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Reporting days, time zone and which widgets are available',
        response: { 200: dataResponseSchema(dashboardOverviewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(dashboard.overview(await authenticate(request))),
  );

  api.get(
    '/students',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'School totals and student counts by category and school',
        query: studentsSummaryQuerySchema,
        response: { 200: dataResponseSchema(studentsSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'students', request.query, () =>
          dashboard.students(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/registrations',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Student and exam registrations today, this week and in a date range',
        query: periodQuerySchema,
        response: {
          200: dataResponseSchema(registrationsSummarySchema),
          ...standardErrorResponses,
        },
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
    '/payments',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Payments created in a date range, by status and by paid / pending group',
        query: periodQuerySchema,
        response: { 200: dataResponseSchema(paymentsSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'payments', request.query, () =>
          dashboard.payments(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/exams',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Live and upcoming exams with registration and attempt counts',
        query: examsSummaryQuerySchema,
        response: { 200: dataResponseSchema(examsSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'exams', request.query, () =>
          dashboard.exams(principal, request.query),
        ),
      );
    },
  );

  api.get(
    '/proctoring',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Proctoring flags waiting for admin review',
        response: { 200: dataResponseSchema(proctoringSummarySchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await cached.widget(principal, 'proctoring', {}, () => dashboard.proctoring(principal)),
      );
    },
  );
}
