import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { SchoolReportExportsService } from './school-report-exports.service.js';
import { requireSchoolScope } from './school-results.rules.js';
import {
  createExportBodySchema,
  exportParamsSchema,
  exportSchema,
  exportsListQuerySchema,
  optionsQuerySchema,
  optionsSchema,
  qualifiedQuerySchema,
  resultsPageSchema,
  resultsQuerySchema,
  sectionPerformanceQuerySchema,
  sectionPerformanceSchema,
} from './school-results.schemas.js';
import { SchoolResultsService } from './school-results.service.js';

/**
 * Permissions School Admins already hold (ADR 0003, school-scoped); no new grant is needed.
 * Students hold `results:read` but not `reports:read`, so they are refused.
 */
export const SchoolResultsPermissions = {
  RESULTS: 'results:read',
  REPORTS: 'reports:read',
} as const;

export function schoolReportExports(deps: AppDependencies): SchoolReportExportsService {
  return new SchoolReportExportsService({
    db: deps.db,
    storage: deps.integrations.storage,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'school-report-exports' }),
    timeZone: deps.config.publicSite.timeZone,
  });
}

/**
 * School Results and Reports: `/api/v1/school-admin/results/*` (ADR 0014). Every route needs
 * `results:read` and `reports:read` AND a school-scoped session (School Admins); the school
 * always comes from the session. Strict query and body schemas reject `schoolId` with 400.
 */
export function schoolResultsController(api: ApiRouter, deps: AppDependencies): void {
  const results = new SchoolResultsService({
    db: deps.db,
    timeZone: deps.config.publicSite.timeZone,
  });
  const exports = schoolReportExports(deps);
  const preHandler = requireAccess({
    allPermissions: [SchoolResultsPermissions.RESULTS, SchoolResultsPermissions.REPORTS],
  });
  const tags = ['school-results'];
  const security = [{ sessionCookie: [] }];
  const scopeOf = async (request: Parameters<typeof authenticate>[0]) => {
    const principal = await authenticate(request);
    return { principal, scope: requireSchoolScope(principal) };
  };

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'The school, filter choices (exams, levels, grades, statuses) and export limits',
        query: optionsQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await results.options((await scopeOf(request)).scope)),
  );

  api.get(
    '/',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The school's examination results: one row per student and exam, paged",
        description:
          'Each row is the result of record: the latest PUBLISHED result, or PENDING (no marks) while none is published.',
        query: resultsQuerySchema,
        response: { 200: dataResponseSchema(resultsPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await results.results((await scopeOf(request)).scope, request.query)),
  );

  api.get(
    '/qualified-students',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Students qualified (by default) for the next exam level, paged',
        query: qualifiedQuerySchema,
        response: { 200: dataResponseSchema(resultsPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await results.qualified((await scopeOf(request)).scope, request.query)),
  );

  api.get(
    '/section-performance',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Section averages of the school against the organization (aggregates only)',
        query: sectionPerformanceQuerySchema,
        response: { 200: dataResponseSchema(sectionPerformanceSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await results.sectionPerformance((await scopeOf(request)).scope, request.query)),
  );

  api.get(
    '/exports',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The school's recent report exports (newest first)",
        query: exportsListQuerySchema,
        response: {
          200: dataResponseSchema(exportSchema.array()),
          ...standardErrorResponses,
        },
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
        summary: 'Start an XLSX or PDF export (202; 200 when the same export is still running)',
        description:
          'The file is generated in the background. Poll GET /exports/{id} and download it from /exports/{id}/download once COMPLETED.',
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
        summary: 'Download a completed export (attachment)',
        params: exportParamsSchema,
        response: { 409: errorResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      const file = await exports.download((await scopeOf(request)).scope, request.params.id);
      response
        .status(200)
        .type(file.contentType)
        .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
        .set('Cache-Control', 'no-store')
        .send(Buffer.from(file.body));
      return undefined;
    },
  );
}
