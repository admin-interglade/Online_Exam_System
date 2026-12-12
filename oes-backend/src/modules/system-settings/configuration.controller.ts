import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  configurationSchema,
  historyPageSchema,
  historyQuerySchema,
  maintenanceBannerSchema,
  updateConfigurationBodySchema,
  updateResultSchema,
  validationResultSchema,
} from './configuration.schemas.js';
import { ConfigurationService } from './configuration.service.js';

/**
 * Configuration service HTTP layer (ADR 0011): `/api/v1/admin/settings`. `configuration:read`
 * to view settings and history, `configuration:manage` to validate and change them (Portal and
 * Organization Admins); always the caller's organization.
 */
export function configurationController(api: ApiRouter, deps: AppDependencies): void {
  const service = new ConfigurationService({
    db: deps.db,
    audit: deps.audit,
    config: deps.config,
    cache: deps.cache,
  });
  const tags = ['configuration'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: ['configuration:read'] });
  const canManage = requireAccess({
    allPermissions: ['configuration:read', 'configuration:manage'],
  });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Every managed setting with its value, default, type, range, unit and last change',
        response: { 200: dataResponseSchema(configurationSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.get(await authenticate(request))),
  );

  api.post(
    '/validate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Check a change without saving it (types, ranges, rules between settings)',
        body: updateConfigurationBodySchema,
        response: { 200: dataResponseSchema(validationResultSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.validate(await authenticate(request), request.body)),
  );

  api.put(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary:
          'Change one or more settings, all or none (sensitive ones need acknowledgeSensitive)',
        description:
          '400 VALIDATION_FAILED with one detail per rejected key (`field: body.settings.<key>`); nothing is saved then, and the rejected attempt is recorded in the history.',
        body: updateConfigurationBodySchema,
        response: { 200: dataResponseSchema(updateResultSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.update(await authenticate(request), request.body)),
  );

  api.get(
    '/history',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Configuration change history (newest first), filterable and paged',
        query: historyQuerySchema,
        response: { 200: dataResponseSchema(historyPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.history(await authenticate(request), request.query)),
  );
}

/** `/api/v1/maintenance`: what every visitor needs to know about maintenance. */
export function maintenanceController(api: ApiRouter, deps: AppDependencies): void {
  const service = new ConfigurationService({
    db: deps.db,
    audit: deps.audit,
    config: deps.config,
    cache: deps.cache,
  });

  // PUBLIC: the banner is shown to signed-out visitors too. Only the message and whether it
  // is on; covered by the global rate limit and cached briefly by browsers.
  api.get(
    '/banner',
    {
      schema: {
        tags: ['configuration'],
        summary: 'The maintenance banner of the public site’s organization',
        response: { 200: dataResponseSchema(maintenanceBannerSchema), ...standardErrorResponses },
      },
    },
    async (_request, response) => {
      response.set('Cache-Control', 'public, max-age=60');
      return ok(await service.banner(deps.config.publicSite.organizationId));
    },
  );
}
