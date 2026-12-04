import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { OrganizationRevenuePermissions } from './organization-revenue.permissions.js';
import {
  byCategorySchema,
  byPaymentModeSchema,
  bySchoolQuerySchema,
  bySchoolSchema,
  discountsSchema,
  noQuerySchema,
  optionsSchema,
  paymentStatusSchema,
  reconciliationSchema,
  revenueFilterQuerySchema,
  summarySchema,
  transactionPageSchema,
  transactionsQuerySchema,
  trendsQuerySchema,
  trendsSchema,
} from './organization-revenue.schemas.js';
import { OrganizationRevenueService } from './organization-revenue.service.js';

/**
 * Organization Admin revenue dashboard: `/api/v1/organization-admin/revenue/*` (ADR 0016). One
 * endpoint per widget so a failing widget never blocks the others. Organization Admins only
 * (`organization-admin-dashboard:view` + `payments:read`); the organization comes from the
 * session and no route accepts one. Read-only: nothing here changes a financial record.
 */
export function organizationRevenueController(api: ApiRouter, deps: AppDependencies): void {
  const revenue = new OrganizationRevenueService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  });
  const preHandler = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN],
    allPermissions: [
      OrganizationRevenuePermissions.VIEW_DASHBOARD,
      OrganizationRevenuePermissions.READ_PAYMENTS,
    ],
  });
  const tags = ['organization-revenue'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/options',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Filter choices, currencies, default period and which widgets have data',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await revenue.options(await authenticate(request))),
  );

  const widget = (
    path: string,
    summary: string,
    response: Parameters<typeof dataResponseSchema>[0],
    query: typeof revenueFilterQuerySchema,
    handler:
      'summary' | 'byCategory' | 'byPaymentMode' | 'paymentStatus' | 'discounts' | 'reconciliation',
  ) => {
    api.get(
      path,
      {
        preHandler,
        schema: {
          tags,
          security,
          summary,
          query,
          response: { 200: dataResponseSchema(response), ...standardErrorResponses },
        },
      },
      async (request) => ok(await revenue[handler](await authenticate(request), request.query)),
    );
  };

  widget(
    '/summary',
    'Gross revenue, refunds and net revenue for the period (taxes: not recorded)',
    summarySchema,
    revenueFilterQuerySchema,
    'summary',
  );

  api.get(
    '/trends',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Revenue, refunds and net per day, week or month of the period',
        query: trendsQuerySchema,
        response: { 200: dataResponseSchema(trendsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await revenue.trends(await authenticate(request), request.query)),
  );

  api.get(
    '/by-school',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Revenue per school of the organization, sortable',
        query: bySchoolQuerySchema,
        response: { 200: dataResponseSchema(bySchoolSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await revenue.bySchool(await authenticate(request), request.query)),
  );

  widget(
    '/by-category',
    "Revenue per student category (the student's current category)",
    byCategorySchema,
    revenueFilterQuerySchema,
    'byCategory',
  );
  widget(
    '/by-payment-mode',
    'Revenue by payment mode, payer type and gateway method',
    byPaymentModeSchema,
    revenueFilterQuerySchema,
    'byPaymentMode',
  );
  widget(
    '/payment-status',
    'Payments per status and per collected / pending / failed group',
    paymentStatusSchema,
    revenueFilterQuerySchema,
    'paymentStatus',
  );
  widget(
    '/discounts',
    'Discount and coupon impact (not recorded: reported as unavailable)',
    discountsSchema,
    revenueFilterQuerySchema,
    'discounts',
  );

  api.get(
    '/transactions',
    {
      preHandler,
      schema: {
        tags,
        security,
        summary: 'Payments of the period, paginated, with totals for the same filters (audited)',
        query: transactionsQuerySchema,
        response: { 200: dataResponseSchema(transactionPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await revenue.transactions(await authenticate(request), request.query)),
  );

  widget(
    '/reconciliation',
    'Gateway reconciliation (no settlement data: internal totals only, status NOT_AVAILABLE)',
    reconciliationSchema,
    revenueFilterQuerySchema,
    'reconciliation',
  );
}
