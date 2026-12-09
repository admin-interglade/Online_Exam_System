import type { AppDependencies } from '../../app.js';
import { HEADERS } from '../../common/constants/headers.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { AdminPaymentsPermissions } from './admin-payments.permissions.js';
import {
  paymentDetailSchema,
  paymentListQuerySchema,
  paymentPageSchema,
  paymentParamsSchema,
  refundBodySchema,
  refundResultSchema,
  revenueQuerySchema,
  revenueReportSchema,
} from './admin-payments.schemas.js';
import { adminPaymentsService } from './payment-jobs.js';
import { paymentReconciliationController } from './payment-reconciliation.controller.js';

const tags = ['admin-payments'];
const security = [{ sessionCookie: [] }];

/**
 * Organization Admin payments: `/api/v1/admin/payments` (docs/admin-payments-api.md). The
 * reconciliation routes are declared first so `/reconciliation` is never read as a payment id.
 */
export function adminPaymentsController(api: ApiRouter, deps: AppDependencies): void {
  paymentReconciliationController(api, deps);

  const payments = adminPaymentsService(deps);
  const read = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN],
    allPermissions: [AdminPaymentsPermissions.READ],
  });
  const refund = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN],
    allPermissions: [AdminPaymentsPermissions.REFUND],
  });

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Payments of the organization, newest first, with filters',
        query: paymentListQuerySchema,
        response: { 200: dataResponseSchema(paymentPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await payments.list(await authenticate(request), request.query)),
  );

  api.get(
    '/:paymentId',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'One payment with its other attempts, status history and refunds',
        params: paymentParamsSchema,
        response: { 200: dataResponseSchema(paymentDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await payments.detail(await authenticate(request), request.params.paymentId)),
  );

  api.post(
    '/:paymentId/refunds',
    {
      preHandler: refund,
      schema: {
        tags,
        security,
        summary: 'Refund all or part of a payment (202; idempotent per idempotencyKey)',
        description:
          'Send the same `idempotencyKey` in the body and the `Idempotency-Key` header. A repeated key returns the refund it created (200, or 202 while it is PENDING) and never refunds twice. 409 REFUND_EXCEEDS_BALANCE when the amount is more than the refundable balance; 502 when the gateway did not confirm (the refund stays PENDING and is re-checked).',
        params: paymentParamsSchema,
        body: refundBodySchema,
        response: {
          200: dataResponseSchema(refundResultSchema),
          202: dataResponseSchema(refundResultSchema),
          ...standardErrorResponses,
          409: errorResponseSchema,
          502: errorResponseSchema,
        },
      },
    },
    async (request, response) => {
      const header = request.headers[HEADERS.IDEMPOTENCY_KEY];
      const outcome = await payments.requestRefund(
        await authenticate(request),
        request.params.paymentId,
        request.body,
        typeof header === 'string' ? header : undefined,
      );
      response.status(outcome.replayed && outcome.refund.status !== 'PENDING' ? 200 : 202);
      return ok(outcome.refund);
    },
  );
}

/** Organization Admin reports: `/api/v1/admin/reports` (revenue). */
export function adminReportsController(api: ApiRouter, deps: AppDependencies): void {
  const payments = adminPaymentsService(deps);
  api.get(
    '/revenue',
    {
      preHandler: requireAccess({
        anyRole: [ROLES.ORGANIZATION_ADMIN],
        allPermissions: [AdminPaymentsPermissions.READ_REPORTS],
      }),
      schema: {
        tags,
        security,
        summary: 'Gross collections, refunds and net collections (default: current month)',
        query: revenueQuerySchema,
        response: { 200: dataResponseSchema(revenueReportSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await payments.revenue(await authenticate(request), request.query)),
  );
}
