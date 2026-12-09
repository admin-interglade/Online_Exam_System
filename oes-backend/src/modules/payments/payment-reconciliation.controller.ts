import type { AppDependencies } from '../../app.js';
import { HEADERS } from '../../common/constants/headers.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { paginationQuerySchema } from '../../common/http/pagination.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { AdminPaymentsPermissions } from './admin-payments.permissions.js';
import { IDEMPOTENCY_KEY_PATTERN } from './admin-payments.schemas.js';
import { paymentReconciliationService } from './payment-jobs.js';
import {
  emptyBodySchema,
  mismatchSchema,
  runParamsSchema,
  runRequestResultSchema,
  runSchema,
} from './payment-reconciliation.schemas.js';

const tags = ['payment-reconciliation'];
const security = [{ sessionCookie: [] }];

/**
 * Payment reconciliation: `/api/v1/admin/payments/reconciliation` (docs/admin-payments-api.md).
 * Organization Admins with `payments:reconcile`; the organization comes from the session.
 */
export function paymentReconciliationController(api: ApiRouter, deps: AppDependencies): void {
  const reconciliation = paymentReconciliationService(deps);
  const preHandler = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN],
    allPermissions: [AdminPaymentsPermissions.RECONCILE],
  });

  api.get(
    '/reconciliation',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Reconciliation runs, latest first',
        query: paginationQuerySchema.strict(),
        response: { 200: paginatedResponseSchema(runSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const page = await reconciliation.listRuns(await authenticate(request), request.query);
      return paginated(page.items, page.pagination);
    },
  );

  api.get(
    '/reconciliation/:runId/mismatches',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Mismatches found by one reconciliation run',
        params: runParamsSchema,
        query: paginationQuerySchema.strict(),
        response: { 200: paginatedResponseSchema(mismatchSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const page = await reconciliation.listMismatches(
        await authenticate(request),
        request.params.runId,
        request.query,
      );
      return paginated(page.items, page.pagination);
    },
  );

  api.post(
    '/reconciliation/run',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Start a reconciliation of yesterday (202; idempotent per Idempotency-Key)',
        description:
          'Requires an `Idempotency-Key` header; the same key returns the same run. 409 RECONCILIATION_IN_PROGRESS while another run is in progress; 429 when a manual run was started less than a minute ago.',
        body: emptyBodySchema,
        response: {
          200: dataResponseSchema(runRequestResultSchema),
          202: dataResponseSchema(runRequestResultSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
        },
      },
    },
    async (request, response) => {
      const header = request.headers[HEADERS.IDEMPOTENCY_KEY];
      if (typeof header !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(header)) {
        throw AppError.validation([
          { field: 'header.idempotency-key', issue: 'required: 8–160 letters, digits, _ . : or -' },
        ]);
      }
      const { result, replayed } = await reconciliation.requestRun(
        await authenticate(request),
        header,
      );
      response.status(replayed && result.status !== 'IN_PROGRESS' ? 200 : 202);
      return ok(result);
    },
  );
}
