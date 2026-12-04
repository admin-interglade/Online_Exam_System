import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { requireOrganizationScope } from '../organization-dashboard/index.js';

import {
  comparisonQuerySchema,
  comparisonSchema,
  createExportBodySchema,
  createShareBodySchema,
  exportParamsSchema,
  exportSchema,
  noQuerySchema,
  optionsSchema,
  rankingsQuerySchema,
  rankingsSchema,
  recipientsSchema,
  schoolDetailQuerySchema,
  schoolDetailSchema,
  schoolParamsSchema,
  sectionPerformanceQuerySchema,
  sectionPerformanceSchema,
  sharedReportPageSchema,
  sharedReportSchema,
  sharedReportsQuerySchema,
  sharePageSchema,
  shareParamsSchema,
  shareResultSchema,
  shareSchema,
  sharesQuerySchema,
} from './school-performance.schemas.js';
import { SchoolPerformanceService } from './school-performance.service.js';
import { SchoolPerformanceExportsService } from './school-performance-exports.service.js';
import {
  requireSchoolScope,
  SchoolPerformanceSharesService,
} from './school-performance-shares.service.js';

/**
 * Organization Admins only: the role AND `organization-admin-dashboard:view` (Organization Admin
 * only), `results:read` and `reports:read`. No new permission.
 */
export const SCHOOL_PERFORMANCE_ACCESS = {
  anyRole: ['ORGANIZATION_ADMIN'],
  allPermissions: ['organization-admin-dashboard:view', 'results:read', 'reports:read'],
} as const;

/** School Admins reading reports shared with their own school. */
export const SHARED_REPORTS_ACCESS = {
  anyRole: ['SCHOOL_ADMIN'],
  allPermissions: ['reports:read'],
} as const;

function appOrigin(acceptUrl: string): string {
  try {
    return new URL(acceptUrl).origin;
  } catch {
    return '';
  }
}

export function schoolPerformanceExports(deps: AppDependencies): SchoolPerformanceExportsService {
  return new SchoolPerformanceExportsService({
    db: deps.db,
    storage: deps.integrations.storage,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'school-performance-exports' }),
    timeZone: deps.config.publicSite.timeZone,
  });
}

function shares(deps: AppDependencies): SchoolPerformanceSharesService {
  return new SchoolPerformanceSharesService({
    db: deps.db,
    email: deps.integrations.email,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'school-performance-shares' }),
    timeZone: deps.config.publicSite.timeZone,
    appOrigin: appOrigin(deps.config.auth.invitations.acceptUrl),
  });
}

/**
 * School Performance Comparison: `/api/v1/organization-admin/school-performance/*` (ADR 0019).
 * The organization always comes from the session; strict schemas reject anything else.
 */
export function schoolPerformanceController(api: ApiRouter, deps: AppDependencies): void {
  const analytics = new SchoolPerformanceService({
    db: deps.db,
    timeZone: deps.config.publicSite.timeZone,
  });
  const exports = schoolPerformanceExports(deps);
  const sharing = shares(deps);
  const preHandler = requireAccess(SCHOOL_PERFORMANCE_ACCESS);
  const tags = ['school-performance'];
  const security = [{ sessionCookie: [] }];
  const scopeOf = async (request: Parameters<typeof authenticate>[0]) => {
    const principal = await authenticate(request);
    return { principal, scope: requireOrganizationScope(principal) };
  };

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Filter choices, metrics with their definitions, and comparison limits',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await analytics.options((await scopeOf(request)).scope)),
  );

  api.get(
    '/rankings',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Schools ranked by one metric (ties share a rank; small samples are not ranked)',
        query: rankingsQuerySchema,
        response: { 200: dataResponseSchema(rankingsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await analytics.rankings((await scopeOf(request)).scope, request.query)),
  );

  api.get(
    '/comparison',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Compare 2–10 schools on every metric (sections only for one exam)',
        query: comparisonQuerySchema,
        response: { 200: dataResponseSchema(comparisonSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await analytics.comparison((await scopeOf(request)).scope, request.query)),
  );

  api.get(
    '/section-performance',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Section-wise heatmap of one exam: average section percentage per school',
        query: sectionPerformanceQuerySchema,
        response: { 200: dataResponseSchema(sectionPerformanceSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await analytics.sectionPerformance((await scopeOf(request)).scope, request.query)),
  );

  api.get(
    '/schools/:schoolId',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "One school's performance: figures, ranks, qualifiers, exams and sections",
        params: schoolParamsSchema,
        query: schoolDetailQuerySchema,
        response: { 200: dataResponseSchema(schoolDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await analytics.schoolDetail(
          (await scopeOf(request)).scope,
          request.params.schoolId,
          request.query,
        ),
      ),
  );

  api.get(
    '/schools/:schoolId/share-recipients',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'The School Admins a share of this school’s report would reach',
        params: schoolParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(recipientsSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await sharing.recipients((await scopeOf(request)).scope, request.params.schoolId)),
  );

  // --- exports -------------------------------------------------------------------------------

  api.get(
    '/exports',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'The organization’s 20 most recent performance exports',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(exportSchema.array()), ...standardErrorResponses },
      },
    },
    async (request) => ok(await exports.list((await scopeOf(request)).scope)),
  );

  api.post(
    '/exports',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Start an XLSX or CSV export (202; 200 when the same export is still running)',
        body: createExportBodySchema,
        response: {
          200: dataResponseSchema(exportSchema),
          202: dataResponseSchema(exportSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const { principal, scope } = await scopeOf(request);
      const created = await exports.create(scope, principal.userId, request.body);
      response.status(created.replayed ? 200 : 202);
      return ok(created.export);
    },
  );

  api.get(
    '/exports/:id',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'One export and its status',
        params: exportParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(exportSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await exports.get((await scopeOf(request)).scope, request.params.id)),
  );

  api.get(
    '/exports/:id/download',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Download a completed export (attachment, no-store)',
        params: exportParamsSchema,
        query: noQuerySchema,
        response: { 409: errorResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      const { principal, scope } = await scopeOf(request);
      const file = await exports.download(scope, principal.userId, request.params.id);
      response
        .status(200)
        .type(file.contentType)
        .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
        .set('Cache-Control', 'no-store')
        .set('X-Content-Type-Options', 'nosniff')
        .send(Buffer.from(file.body));
      return undefined;
    },
  );

  // --- shares --------------------------------------------------------------------------------

  api.get(
    '/shares',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Reports shared with School Admins, newest first',
        query: sharesQuerySchema,
        response: { 200: dataResponseSchema(sharePageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await sharing.list((await scopeOf(request)).scope, request.query)),
  );

  api.post(
    '/shares',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "Share a school's performance report with its active School Admins",
        description:
          'Freezes the school report for the given filters and emails each active School Admin of that school a link to it. Repeating the same `requestId` returns the first share (200) and sends nothing.',
        body: createShareBodySchema,
        response: {
          200: dataResponseSchema(shareResultSchema),
          201: dataResponseSchema(shareResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const { principal, scope } = await scopeOf(request);
      const result = await sharing.create(scope, principal.userId, request.body);
      response.status(result.replayed ? 200 : 201);
      return ok(result);
    },
  );

  api.get(
    '/shares/:id',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'One share: the frozen report, recipients and delivery status',
        params: shareParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(shareSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await sharing.get((await scopeOf(request)).scope, request.params.id)),
  );
}

/**
 * School Admin side: `/api/v1/school-admin/shared-performance-reports` — only reports shared with
 * the caller's own school (from the session); another school's report is 404.
 */
export function sharedReportsController(api: ApiRouter, deps: AppDependencies): void {
  const sharing = shares(deps);
  const preHandler = requireAccess(SHARED_REPORTS_ACCESS);
  const tags = ['school-performance'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Performance reports shared with your school, newest first',
        query: sharedReportsQuerySchema,
        response: { 200: dataResponseSchema(sharedReportPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(await sharing.listForSchool(requireSchoolScope(principal), request.query));
    },
  );

  api.get(
    '/:id',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'One performance report shared with your school',
        params: shareParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(sharedReportSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      return ok(
        await sharing.getForSchool(
          requireSchoolScope(principal),
          principal.userId,
          request.params.id,
        ),
      );
    },
  );
}
