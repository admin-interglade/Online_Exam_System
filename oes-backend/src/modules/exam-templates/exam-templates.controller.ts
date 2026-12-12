import { z } from 'zod';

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

import { ExamTemplatePermissions } from './exam-templates.permissions.js';
import {
  createTemplateBodySchema,
  listTemplatesQuerySchema,
  templateActionBodySchema,
  templateOptionsSchema,
  templateParamsSchema,
  templateSchema,
  templateSummarySchema,
  templateVersionQuerySchema,
  updateTemplateBodySchema,
  usableVersionSchema,
  usableVersionsQuerySchema,
} from './exam-templates.schemas.js';
import { ExamTemplatesService } from './exam-templates.service.js';

const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/**
 * Exam templates for Portal Admins: `/api/v1/admin/exam-templates`. HTTP only: schemas, guards
 * and the request → service → response mapping.
 */
export function examTemplatesController(api: ApiRouter, deps: AppDependencies): void {
  const templates = new ExamTemplatesService({ db: deps.db, audit: deps.audit });
  const tags = ['exam-templates'];
  const security = [{ sessionCookie: [] }];
  // Students hold exams:read, so every route also requires a central admin role.
  const canRead = requireAccess({
    allPermissions: [ExamTemplatePermissions.READ],
    anyRole: CENTRAL_ADMINS,
  });
  const canManage = requireAccess({
    allPermissions: [ExamTemplatePermissions.READ, ExamTemplatePermissions.MANAGE],
    anyRole: CENTRAL_ADMINS,
  });
  const conflicts = { 409: errorResponseSchema, ...standardErrorResponses };
  const one = dataResponseSchema(templateSchema);

  api.get(
    '/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Categories, levels, accepted values, question bank topics, defaults and limits',
        response: { 200: dataResponseSchema(templateOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await templates.options(await authenticate(request))),
  );

  api.get(
    '/usable-versions',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary:
          'Published actual template versions of one category and level that an exam may follow',
        query: usableVersionsQuerySchema,
        response: {
          200: dataResponseSchema(z.array(usableVersionSchema)),
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(await templates.usableVersions(await authenticate(request), request.query)),
  );

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Templates with their latest version; search, filters, sort and pages',
        query: listTemplatesQuerySchema,
        response: {
          200: paginatedResponseSchema(templateSummarySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await templates.list(await authenticate(request), request.query);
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
        summary: 'Create a template as DRAFT version 1',
        body: createTemplateBodySchema,
        response: { 201: one, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      const created = await templates.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One template: its latest version, or `?version=` for an earlier one',
        params: templateParamsSchema,
        query: templateVersionQuerySchema,
        response: { 200: one, ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await templates.get(await authenticate(request), request.params.id, request.query.version),
      ),
  );

  api.put(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Save the DRAFT version (whole configuration). 409 when published or stale',
        params: templateParamsSchema,
        body: updateTemplateBodySchema,
        response: { 200: one, ...conflicts },
      },
    },
    async (request) =>
      ok(await templates.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/validate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Check the DRAFT version against the approved question bank and store the result',
        params: templateParamsSchema,
        body: templateActionBodySchema,
        response: { 200: one, ...conflicts },
      },
    },
    async (request) =>
      ok(await templates.validate(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/publish',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Publish the DRAFT version after a fresh, successful question bank check',
        description:
          '422 `EXAM_TEMPLATE_NOT_PUBLISHABLE` lists the problems in `details`; the failed check is stored and returned by `GET /:id`.',
        params: templateParamsSchema,
        body: templateActionBodySchema,
        response: { 200: one, 422: errorResponseSchema, ...conflicts },
      },
    },
    async (request) =>
      ok(await templates.publish(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/versions',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Start the next version as a DRAFT copy of the latest published version',
        params: templateParamsSchema,
        response: { 201: one, ...conflicts },
      },
    },
    async (request, response) => {
      const created = await templates.createVersion(await authenticate(request), request.params.id);
      response.status(201);
      return ok(created);
    },
  );
}
