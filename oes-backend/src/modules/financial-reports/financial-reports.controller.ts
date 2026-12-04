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

import { FinancialReportExportsService } from './financial-report-exports.service.js';
import { FinancialReportsPermissions } from './financial-reports.permissions.js';
import {
  createExportBodySchema,
  exportParamsSchema,
  exportSchema,
  noQuerySchema,
  optionsSchema,
  schoolSummaryPreviewSchema,
  schoolSummaryQuerySchema,
  transactionPreviewSchema,
  transactionsQuerySchema,
} from './financial-reports.schemas.js';
import { FinancialReportsService } from './financial-reports.service.js';

export function financialReportExports(deps: AppDependencies): FinancialReportExportsService {
  return new FinancialReportExportsService({
    db: deps.db,
    storage: deps.integrations.storage,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'financial-report-exports' }),
    timeZone: deps.config.publicSite.timeZone,
  });
}

/**
 * Financial reports: `/api/v1/organization-admin/financial-reports/*` (ADR 0018). Organization
 * Admins only (`organization-admin-dashboard:view` + `payments:read` + `reports:read`); the
 * organization comes from the session and no route accepts one. Previews are read-only; exports
 * are background jobs whose files are served only by the authenticated download route.
 */
export function financialReportsController(api: ApiRouter, deps: AppDependencies): void {
  const reports = new FinancialReportsService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  });
  const exports = financialReportExports(deps);
  const preHandler = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN],
    allPermissions: [
      FinancialReportsPermissions.VIEW_DASHBOARD,
      FinancialReportsPermissions.READ_PAYMENTS,
      FinancialReportsPermissions.READ_REPORTS,
    ],
  });
  const tags = ['financial-reports'];
  const security = [{ sessionCookie: [] }];
  const stateErrors = { ...standardErrorResponses, 409: errorResponseSchema };

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Report types and columns, filter choices, formats, limits and retention',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await reports.options(await authenticate(request))),
  );

  api.get(
    '/transactions',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Transaction-level report preview (paged; totals cover every matching row)',
        description:
          'Same filters and figures as the revenue dashboard. Viewing is audited (personal data).',
        query: transactionsQuerySchema,
        response: { 200: dataResponseSchema(transactionPreviewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await reports.transactions(await authenticate(request), request.query)),
  );

  api.get(
    '/school-summary',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'School-wise payment summary preview (payments, not invoices)',
        query: schoolSummaryQuerySchema,
        response: {
          200: dataResponseSchema(schoolSummaryPreviewSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await reports.schoolSummary(await authenticate(request), request.query)),
  );

  api.get(
    '/exports',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: "The organization's recent exports, newest first",
        query: noQuerySchema,
        response: { 200: dataResponseSchema(exportSchema.array()), ...standardErrorResponses },
      },
    },
    async (request) => ok(await exports.list(await authenticate(request))),
  );

  api.post(
    '/exports',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Start an XLSX, CSV or PDF export (202; 200 when the same request is replayed)',
        description:
          'The file is generated in the background. Poll GET /exports/{id} and download it from /exports/{id}/download once COMPLETED. Send `confirmed: true`, and one `requestId` per click so a repeated submission returns the same job.',
        body: createExportBodySchema,
        response: {
          200: dataResponseSchema(exportSchema),
          202: dataResponseSchema(exportSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const created = await exports.create(await authenticate(request), request.body);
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
        summary: 'One export: status, progress, file details or failure',
        params: exportParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(exportSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await exports.get(await authenticate(request), request.params.id)),
  );

  api.post(
    '/exports/:id/retry',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Queue a failed export again (same job id)',
        params: exportParamsSchema,
        response: { 202: dataResponseSchema(exportSchema), ...stateErrors },
      },
    },
    async (request, response) => {
      const retried = await exports.retry(await authenticate(request), request.params.id);
      response.status(202);
      return ok(retried);
    },
  );

  api.get(
    '/exports/:id/download',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Download a completed export (attachment, never cached)',
        params: exportParamsSchema,
        query: noQuerySchema,
        response: { ...stateErrors, 410: errorResponseSchema },
      },
    },
    async (request, response) => {
      const file = await exports.download(await authenticate(request), request.params.id);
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
}
