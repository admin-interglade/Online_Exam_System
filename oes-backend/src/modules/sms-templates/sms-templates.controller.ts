import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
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

import { MessageTemplatesPermissions } from './sms-templates.permissions.js';
import {
  changeStatusBodySchema,
  createTemplateBodySchema,
  listTemplatesQuerySchema,
  noQuerySchema,
  previewDraftBodySchema,
  previewSchema,
  previewTemplateBodySchema,
  templateOptionsSchema,
  templateParamsSchema,
  templateSchema,
  templateSummarySchema,
  updateTemplateBodySchema,
  versionSummarySchema,
} from './sms-templates.schemas.js';
import { SmsTemplatesService } from './sms-templates.service.js';

/**
 * SMS template management: `/api/v1/admin/sms-templates/*`. Portal Admins only (role plus
 * `message-templates:read` / `message-templates:manage`). The organization comes from the
 * session; a template of another organization is a 404.
 */
export function smsTemplatesController(api: ApiRouter, deps: AppDependencies): void {
  const service = new SmsTemplatesService({
    db: deps.db,
    audit: deps.audit,
    dltRequired: deps.config.messaging.dltRequired,
  });
  const canRead = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [MessageTemplatesPermissions.READ],
  });
  const canManage = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [MessageTemplatesPermissions.MANAGE],
  });
  const tags = ['sms-templates'];
  const security = [{ sessionCookie: [] }];
  const stateErrors = {
    ...standardErrorResponses,
    409: errorResponseSchema,
    422: errorResponseSchema,
  };

  // Fixed paths are declared before `/:templateId`, so they always win.
  api.get(
    '/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Event types with their placeholders, languages, statuses and field limits',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(templateOptionsSchema), ...standardErrorResponses },
      },
    },
    () => ok(service.options()),
  );

  api.post(
    '/preview',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Validate and render unsaved content with sample data (nothing is stored)',
        description:
          'Returns the rendered message, its character count and parts, the placeholder findings and the DLT check.',
        body: previewDraftBodySchema,
        response: { 200: dataResponseSchema(previewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(service.previewDraft(await authenticate(request), request.body)),
  );

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'SMS templates (search, filters by event type, language and status, paged)',
        query: listTemplatesQuerySchema,
        response: {
          200: paginatedResponseSchema(templateSummarySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await service.list(await authenticate(request), request.query);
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
        summary: 'Create an SMS template as version 1 (DRAFT or INACTIVE)',
        description:
          'One template per event type and language (409 SMS_TEMPLATE_EXISTS). The response carries the validation; activation is a separate request.',
        body: createTemplateBodySchema,
        response: { 201: dataResponseSchema(templateSchema), ...stateErrors },
      },
    },
    async (request, response) => {
      const created = await service.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.get(
    '/:templateId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One template with its latest version, validation and allowed placeholders',
        params: templateParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(templateSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await service.get(await authenticate(request), request.params.templateId)),
  );

  api.put(
    '/:templateId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Save a template: edits a draft in place, otherwise creates the next version',
        params: templateParamsSchema,
        body: updateTemplateBodySchema,
        response: { 200: dataResponseSchema(templateSchema), ...stateErrors },
      },
    },
    async (request) =>
      ok(
        await service.update(await authenticate(request), request.params.templateId, request.body),
      ),
  );

  api.patch(
    '/:templateId/status',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Activate a version (after placeholder and DLT checks) or deactivate the template',
        description:
          '422 SMS_TEMPLATE_INVALID lists the problems. Messages already queued keep the version they were created with.',
        params: templateParamsSchema,
        body: changeStatusBodySchema,
        response: { 200: dataResponseSchema(templateSchema), ...stateErrors },
      },
    },
    async (request) =>
      ok(
        await service.changeStatus(
          await authenticate(request),
          request.params.templateId,
          request.body,
        ),
      ),
  );

  api.get(
    '/:templateId/versions',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Version history of a template, newest first',
        params: templateParamsSchema,
        query: noQuerySchema,
        response: {
          200: dataResponseSchema(versionSummarySchema.array()),
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(await service.versions(await authenticate(request), request.params.templateId)),
  );

  api.post(
    '/:templateId/preview',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Validate and render a version (or unsaved edits) with sample data',
        params: templateParamsSchema,
        body: previewTemplateBodySchema,
        response: { 200: dataResponseSchema(previewSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.preview(await authenticate(request), request.params.templateId, request.body),
      ),
  );
}
