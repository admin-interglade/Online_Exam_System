import express from 'express';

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

import { StudyMaterialsPermissions } from './study-materials.permissions.js';
import {
  createMaterialBodySchema,
  createSectionBodySchema,
  createTopicBodySchema,
  downloadSchema,
  listMaterialsQuerySchema,
  materialParamsSchema,
  materialSchema,
  noBodySchema,
  noQuerySchema,
  optionsSchema,
  previewSchema,
  sectionSchema,
  setVisibilityBodySchema,
  studentDetailSchema,
  studentListQuerySchema,
  studentListResponseSchema,
  topicSchema,
  updateMaterialBodySchema,
  videoBodySchema,
} from './study-materials.schemas.js';
import { StudyMaterialsService } from './study-materials.service.js';

const security = [{ sessionCookie: [] }];

function service(deps: AppDependencies): StudyMaterialsService {
  return new StudyMaterialsService({
    db: deps.db,
    audit: deps.audit,
    storage: deps.integrations.storage,
    logger: deps.logger.child({ component: 'study-materials' }),
    config: {
      ...deps.config.studyMaterials,
      ipPepper: deps.config.security.cookieSecret,
    },
  });
}

/** Study material library for Portal Admins: `/api/v1/admin/study-materials`. */
export function adminStudyMaterialsController(api: ApiRouter, deps: AppDependencies): void {
  const materials = service(deps);
  const read = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [StudyMaterialsPermissions.READ],
  });
  const manage = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [StudyMaterialsPermissions.MANAGE],
  });
  const tags = ['study-materials'];
  const conflicts = { 409: errorResponseSchema, 422: errorResponseSchema };
  const { maxFileBytes, maxVideoBytes } = deps.config.studyMaterials;
  // The whole file is buffered in memory, so the limits are modest (see the environment file).
  const upload = express.raw({
    type: 'multipart/form-data',
    limit: Math.max(maxFileBytes, maxVideoBytes) + 1024 * 1024,
  });

  api.get(
    '/options',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Levels, categories, sections with topics, types and limits for the form',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await materials.options(await authenticate(request))),
  );

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Study materials of the organization (all statuses, filters, paged)',
        query: listMaterialsQuerySchema,
        response: { 200: paginatedResponseSchema(materialSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await materials.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.post(
    '/',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Create a study material as a draft',
        body: createMaterialBodySchema,
        response: {
          201: dataResponseSchema(materialSchema),
          ...standardErrorResponses,
          ...conflicts,
        },
      },
    },
    async (request, response) => {
      const created = await materials.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.post(
    '/sections',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Add a section',
        body: createSectionBodySchema,
        response: {
          201: dataResponseSchema(sectionSchema),
          ...standardErrorResponses,
          ...conflicts,
        },
      },
    },
    async (request, response) => {
      const created = await materials.createSection(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.post(
    '/topics',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Add a topic to a section',
        body: createTopicBodySchema,
        response: {
          201: dataResponseSchema(topicSchema),
          ...standardErrorResponses,
          ...conflicts,
        },
      },
    },
    async (request, response) => {
      const created = await materials.createTopic(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'One study material with its full detail',
        params: materialParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(materialSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await materials.get(await authenticate(request), request.params.id)),
  );

  api.put(
    '/:id',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Change a study material (stale expectedUpdatedAt is a 409)',
        params: materialParamsSchema,
        body: updateMaterialBodySchema,
        response: {
          200: dataResponseSchema(materialSchema),
          ...standardErrorResponses,
          ...conflicts,
        },
      },
    },
    async (request) =>
      ok(await materials.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/file',
    {
      preHandler: [manage, upload],
      schema: {
        tags,
        security,
        summary: 'Upload or replace the file of a PDF, worksheet or video material',
        description:
          'multipart/form-data with one `file` part. PDF and WORKSHEET: pdf, docx, xlsx, pptx (WORKSHEET also png, jpeg). VIDEO: mp4, webm. 413 too large, 415 unsupported, 422 rejected.',
        params: materialParamsSchema,
        response: {
          200: dataResponseSchema(materialSchema),
          ...standardErrorResponses,
          ...conflicts,
          413: errorResponseSchema,
          415: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(
        await materials.uploadFile(
          await authenticate(request),
          request.params.id,
          request.body,
          request.headers['content-type'],
        ),
      ),
  );

  api.post(
    '/:id/video',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Set the video link of a video link material',
        params: materialParamsSchema,
        body: videoBodySchema,
        response: {
          200: dataResponseSchema(materialSchema),
          ...standardErrorResponses,
          ...conflicts,
        },
      },
    },
    async (request) =>
      ok(await materials.setVideo(await authenticate(request), request.params.id, request.body)),
  );

  api.patch(
    '/:id/visibility',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Change who can see the material (atomic)',
        params: materialParamsSchema,
        body: setVisibilityBodySchema,
        response: {
          200: dataResponseSchema(materialSchema),
          ...standardErrorResponses,
          ...conflicts,
        },
      },
    },
    async (request) =>
      ok(
        await materials.setVisibility(await authenticate(request), request.params.id, request.body),
      ),
  );

  const transitions = [
    ['publish', 'Publish a complete draft (idempotent)', 'publish'],
    ['unpublish', 'Return a published material to draft', 'unpublish'],
    ['archive', 'Archive (soft delete) a material', 'archive'],
    ['restore', 'Restore an archived material as a draft', 'restore'],
  ] as const;
  for (const [path, summary, method] of transitions) {
    api.post(
      `/:id/${path}`,
      {
        preHandler: manage,
        schema: {
          tags,
          security,
          summary,
          params: materialParamsSchema,
          body: noBodySchema,
          response: {
            200: dataResponseSchema(materialSchema),
            ...standardErrorResponses,
            ...conflicts,
          },
        },
      },
      async (request) =>
        ok(await materials[method](await authenticate(request), request.params.id)),
    );
  }

  api.get(
    '/:id/preview',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'What a student would get for this material (no visibility check, no logs)',
        params: materialParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(previewSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await materials.preview(await authenticate(request), request.params.id)),
  );
}

/** Study material library for students: `/api/v1/student/study-materials`. */
export function studentStudyMaterialsController(api: ApiRouter, deps: AppDependencies): void {
  const materials = service(deps);
  const view = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: [StudyMaterialsPermissions.VIEW],
  });
  const tags = ['study-materials-student'];

  api.get(
    '/',
    {
      preHandler: view,
      schema: {
        tags,
        security,
        summary: 'Published study materials this student may see (filters, paged)',
        query: studentListQuerySchema,
        response: { 200: studentListResponseSchema, ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await materials.studentList(await authenticate(request), request.query);
      return {
        data: result.items,
        meta: { pagination: result.pagination, filters: result.filters },
      };
    },
  );

  api.get(
    '/:id',
    {
      preHandler: view,
      schema: {
        tags,
        security,
        summary: 'Open a material: content, a short-lived access URL, or a video link',
        params: materialParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(studentDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await materials.studentGet(await authenticate(request), request.params.id)),
  );

  for (const method of ['get', 'post'] as const) {
    api[method](
      '/:id/download',
      {
        preHandler: view,
        schema: {
          tags,
          security,
          summary: 'A short-lived download URL (403 when downloading is not allowed)',
          params: materialParamsSchema,
          ...(method === 'get' ? { query: noQuerySchema } : { body: noBodySchema }),
          response: { 200: dataResponseSchema(downloadSchema), ...standardErrorResponses },
        },
      },
      async (request) =>
        ok(await materials.studentDownload(await authenticate(request), request.params.id)),
    );
  }
}
