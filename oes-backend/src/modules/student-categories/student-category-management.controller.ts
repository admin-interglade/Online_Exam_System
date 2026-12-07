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

import { StudentCategoryPermissions } from './student-category-management.permissions.js';
import {
  categoryDetailSchema,
  categoryParamsSchema,
  categorySchema,
  categoryStatusBodySchema,
  createCategoryBodySchema,
  listCategoriesQuerySchema,
  updateCategoryBodySchema,
} from './student-category-management.schemas.js';
import { StudentCategoryManagementService } from './student-category-management.service.js';

/**
 * Portal Admin category configuration: `/api/v1/admin/student-categories`. There is deliberately
 * no DELETE route: categories linked to students or exams are deactivated, never removed.
 */
export function studentCategoryManagementController(api: ApiRouter, deps: AppDependencies): void {
  const categories = new StudentCategoryManagementService({ db: deps.db, audit: deps.audit });
  const tags = ['student-categories'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: [StudentCategoryPermissions.READ] });
  const canManage = requireAccess({
    allPermissions: [StudentCategoryPermissions.READ, StudentCategoryPermissions.MANAGE],
  });
  const conflicts = { 409: errorResponseSchema, ...standardErrorResponses };

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Categories (active and inactive) with filters by name, age, grade and status',
        query: listCategoriesQuerySchema,
        response: { 200: paginatedResponseSchema(categorySchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await categories.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One category with the exams that use it',
        params: categoryParamsSchema,
        response: { 200: dataResponseSchema(categoryDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await categories.get(await authenticate(request), request.params.id)),
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a category (409 when its name or ranges clash with another)',
        body: createCategoryBodySchema,
        response: { 201: dataResponseSchema(categoryDetailSchema), ...conflicts },
      },
    },
    async (request, response) => {
      const created = await categories.create(await authenticate(request), request.body);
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
        summary: 'Change a category (only the fields sent change)',
        params: categoryParamsSchema,
        body: updateCategoryBodySchema,
        response: { 200: dataResponseSchema(categoryDetailSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await categories.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/deactivate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Deactivate a category: it stays on students and exams but is no longer offered',
        params: categoryParamsSchema,
        body: categoryStatusBodySchema,
        response: { 200: dataResponseSchema(categoryDetailSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(
        await categories.setActive(
          await authenticate(request),
          request.params.id,
          false,
          request.body,
        ),
      ),
  );

  api.post(
    '/:id/activate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Activate a category (409 when it would overlap another active category)',
        params: categoryParamsSchema,
        body: categoryStatusBodySchema,
        response: { 200: dataResponseSchema(categoryDetailSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(
        await categories.setActive(
          await authenticate(request),
          request.params.id,
          true,
          request.body,
        ),
      ),
  );
}
