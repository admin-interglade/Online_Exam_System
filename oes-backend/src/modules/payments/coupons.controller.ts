import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  couponBodySchema,
  couponParamsSchema,
  couponSchema,
  couponStatusBodySchema,
  listCouponsQuerySchema,
} from './coupons.schemas.js';
import { CouponsService } from './coupons.service.js';
import { FeeConfigurationPermissions } from './fee-configuration.permissions.js';

/**
 * Discount coupons: `/api/v1/admin/coupons` (Organization and Portal Admins). No DELETE:
 * redemptions reference coupons, so they are deactivated instead.
 */
export function couponsController(api: ApiRouter, deps: AppDependencies): void {
  const coupons = new CouponsService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  });
  const tags = ['coupons'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: [FeeConfigurationPermissions.READ] });
  const canManage = requireAccess({
    allPermissions: [FeeConfigurationPermissions.READ, FeeConfigurationPermissions.MANAGE],
  });
  const writeErrors = {
    409: errorResponseSchema,
    422: errorResponseSchema,
    ...standardErrorResponses,
  };

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Coupons with code search and filters by status and discount type',
        query: listCouponsQuerySchema,
        response: { 200: paginatedResponseSchema(couponSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await coupons.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a coupon (409 COUPON_CODE_EXISTS for a code already used)',
        body: couponBodySchema,
        response: { 201: dataResponseSchema(couponSchema), ...writeErrors },
      },
    },
    async (request, response) => {
      const created = await coupons.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.put(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary:
          'Replace a coupon (422 COUPON_USAGE_LIMIT_BELOW_USED when the limit is below its uses)',
        params: couponParamsSchema,
        body: couponBodySchema,
        response: { 200: dataResponseSchema(couponSchema), ...writeErrors },
      },
    },
    async (request) =>
      ok(await coupons.update(await authenticate(request), request.params.id, request.body)),
  );

  api.patch(
    '/:id/status',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Activate or deactivate a coupon',
        params: couponParamsSchema,
        body: couponStatusBodySchema,
        response: { 200: dataResponseSchema(couponSchema), ...writeErrors },
      },
    },
    async (request) =>
      ok(await coupons.setStatus(await authenticate(request), request.params.id, request.body)),
  );
}
