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

import { FeeConfigurationPermissions } from './fee-configuration.permissions.js';
import {
  feeConfigurationBodySchema,
  feeConfigurationOptionsSchema,
  feeConfigurationParamsSchema,
  feeConfigurationSchema,
  feeStatusBodySchema,
  listFeeConfigurationsQuerySchema,
} from './fee-configuration.schemas.js';
import { FeeConfigurationService } from './fee-configuration.service.js';

/**
 * Registration fee configuration: `/api/v1/admin/fee-configurations` (Organization and Portal
 * Admins). No DELETE: payments reference fees, so they are deactivated instead.
 */
export function feeConfigurationController(api: ApiRouter, deps: AppDependencies): void {
  const fees = new FeeConfigurationService({ db: deps.db, audit: deps.audit });
  const tags = ['fee-configurations'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: [FeeConfigurationPermissions.READ] });
  const canManage = requireAccess({
    allPermissions: [FeeConfigurationPermissions.READ, FeeConfigurationPermissions.MANAGE],
  });
  const conflicts = { 409: errorResponseSchema, ...standardErrorResponses };

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Fee configurations with filters by category, exam cycle and status',
        query: listFeeConfigurationsQuerySchema,
        response: {
          200: paginatedResponseSchema(feeConfigurationSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await fees.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Form options: the categories and the exam cycle codes already used',
        response: {
          200: dataResponseSchema(feeConfigurationOptionsSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await fees.options(await authenticate(request))),
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Add a fee (409 FEE_PERIOD_OVERLAP when an active fee covers the same dates)',
        body: feeConfigurationBodySchema,
        response: { 201: dataResponseSchema(feeConfigurationSchema), ...conflicts },
      },
    },
    async (request, response) => {
      const created = await fees.create(await authenticate(request), request.body);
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
        summary: 'Replace a fee (409 FEE_PERIOD_OVERLAP when an active fee covers the same dates)',
        params: feeConfigurationParamsSchema,
        body: feeConfigurationBodySchema,
        response: { 200: dataResponseSchema(feeConfigurationSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await fees.update(await authenticate(request), request.params.id, request.body)),
  );

  api.patch(
    '/:id/status',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Activate (overlap-checked) or deactivate a fee',
        params: feeConfigurationParamsSchema,
        body: feeStatusBodySchema,
        response: { 200: dataResponseSchema(feeConfigurationSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await fees.setStatus(await authenticate(request), request.params.id, request.body)),
  );
}
