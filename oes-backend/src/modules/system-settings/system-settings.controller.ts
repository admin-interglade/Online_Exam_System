import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { SystemSettingsPermissions } from './system-settings.permissions.js';
import {
  createSystemSettingBodySchema,
  listSystemSettingsQuerySchema,
  systemSettingParamsSchema,
  systemSettingSchema,
  updateSystemSettingBodySchema,
} from './system-settings.schemas.js';
import { SystemSettingsService } from './system-settings.service.js';

/** HTTP layer for system settings: `/api/v1/system-settings` (Organization Admin). */
export function systemSettingsController(api: ApiRouter, deps: AppDependencies): void {
  const service = new SystemSettingsService({ db: deps.db, audit: deps.audit, cache: deps.cache });
  const tags = ['system-settings'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: [SystemSettingsPermissions.READ] });
  const canManage = requireAccess({ allPermissions: [SystemSettingsPermissions.MANAGE] });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Settings that apply to the caller’s organization (GLOBAL, organization, school)',
        query: listSystemSettingsQuerySchema,
        response: {
          200: dataResponseSchema(systemSettingSchema.array()),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await service.list(await authenticate(request), request.query)),
  );

  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One system setting',
        params: systemSettingParamsSchema,
        response: { 200: dataResponseSchema(systemSettingSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.get(await authenticate(request), request.params.id)),
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create an organization- or school-level setting',
        body: createSystemSettingBodySchema,
        response: {
          201: dataResponseSchema(systemSettingSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const created = await service.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.patch(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change a setting’s value or description',
        params: systemSettingParamsSchema,
        body: updateSystemSettingBodySchema,
        response: { 200: dataResponseSchema(systemSettingSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await service.update(await authenticate(request), request.params.id, request.body)),
  );

  api.delete(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Delete a setting (the next less specific value applies again)',
        params: systemSettingParamsSchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      await service.remove(await authenticate(request), request.params.id);
      response.status(204);
      return undefined;
    },
  );
}
