import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { __Name__Permissions } from './__name__.permissions.js';
import {
  __nameCamel__ParamsSchema,
  __nameCamel__Schema,
  create__Name__BodySchema,
  list__Name__QuerySchema,
} from './__name__.schemas.js';
import { __Name__Service } from './__name__.service.js';

/**
 * HTTP layer: routes, schemas, guards, and the request → service → response mapping.
 * No business logic and no database access here.
 */
export function __nameCamel__Controller(api: ApiRouter, deps: AppDependencies): void {
  const service = new __Name__Service({ db: deps.db, audit: deps.audit });
  const tags = ['__name__'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/',
    {
      preHandler: requireAccess({ allPermissions: [__Name__Permissions.READ] }),
      schema: {
        tags,
        security,
        query: list__Name__QuerySchema,
        response: { 200: paginatedResponseSchema(__nameCamel__Schema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await service.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: requireAccess({ allPermissions: [__Name__Permissions.READ] }),
      schema: {
        tags,
        security,
        params: __nameCamel__ParamsSchema,
        response: { 200: dataResponseSchema(__nameCamel__Schema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.get(await authenticate(request), request.params.id)),
  );

  api.post(
    '/',
    {
      preHandler: requireAccess({ allPermissions: [__Name__Permissions.CREATE] }),
      schema: {
        tags,
        security,
        body: create__Name__BodySchema,
        response: { 201: dataResponseSchema(__nameCamel__Schema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      const created = await service.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );
}
