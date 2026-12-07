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
import { createRateLimiter } from '../../middleware/security.js';

import { EmailTemplatesPermissions } from './email-templates.permissions.js';
import {
  changeStatusBodySchema,
  createTemplateBodySchema,
  listTemplatesQuerySchema,
  noQuerySchema,
  previewDraftBodySchema,
  previewSchema,
  previewTemplateBodySchema,
  sendTestBodySchema,
  templateOptionsSchema,
  templateParamsSchema,
  templateSchema,
  templateSummarySchema,
  testResultSchema,
  updateTemplateBodySchema,
  versionParamsSchema,
  versionSchema,
  versionSummarySchema,
} from './email-templates.schemas.js';
import { EmailTemplatesService } from './email-templates.service.js';

/**
 * Email template management: `/api/v1/admin/email-templates/*`. Portal Admins only (role plus
 * `email-templates:read` / `email-templates:manage`). The organization comes from the session;
 * no route accepts one, and a template of another organization is a 404.
 */
export function emailTemplatesController(api: ApiRouter, deps: AppDependencies): void {
  const service = new EmailTemplatesService({
    db: deps.db,
    audit: deps.audit,
    email: deps.integrations.email,
    idempotency: deps.integrations.idempotency,
  });
  const canRead = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [EmailTemplatesPermissions.READ],
  });
  const canManage = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [EmailTemplatesPermissions.MANAGE],
  });
  const testLimiter = createRateLimiter(deps.config.email.testRateLimit);
  const tags = ['email-templates'];
  const security = [{ sessionCookie: [] }];
  const one = { 200: dataResponseSchema(templateSchema), ...standardErrorResponses };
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
        summary: 'Render content that is not saved yet with sample data (nothing is stored)',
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
        summary: 'Email templates (search, filters by event type, language and status, paged)',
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
        summary: 'Create a template as version 1 (DRAFT or INACTIVE)',
        description:
          'One template per event type and language (409 EMAIL_TEMPLATE_EXISTS). The response carries the placeholder validation; activation is a separate request.',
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
        response: one,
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
        description:
          'An ACTIVE or INACTIVE version is never rewritten, so emails already queued keep their content. The new version stays DRAFT or INACTIVE until it is activated.',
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
        summary: 'Activate a version (after placeholder validation) or deactivate the template',
        description:
          '422 EMAIL_TEMPLATE_INVALID lists the placeholder problems. Activating replaces the active version; emails already queued keep the version they were created with.',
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

  api.get(
    '/:templateId/versions/:version',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One version with its content and validation',
        params: versionParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(versionSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.getVersion(
          await authenticate(request),
          request.params.templateId,
          request.params.version,
        ),
      ),
  );

  api.post(
    '/:templateId/preview',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Render a version (or unsaved edits) with sample data, as HTML and plain text',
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

  api.post(
    '/:templateId/test',
    {
      preHandler: [testLimiter, canManage],
      schema: {
        tags,
        security,
        summary: 'Send a marked test email with sample data to one recipient',
        description:
          'Not recorded in the notification history and never starts a business event. Send one `requestId` per click; repeating it sends nothing new (`replayed: true`). 502 when the provider refuses.',
        params: templateParamsSchema,
        body: sendTestBodySchema,
        response: {
          200: dataResponseSchema(testResultSchema),
          ...standardErrorResponses,
          502: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(
        await service.sendTest(
          await authenticate(request),
          request.params.templateId,
          request.body,
        ),
      ),
  );
}
