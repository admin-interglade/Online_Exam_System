import express from 'express';

import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import {
  createSchoolAdminBodySchema,
  createSchoolAdminResultSchema,
  SchoolAdminAccountsService,
  schoolAdminParamsSchema,
  schoolAdminSchema,
  type SchoolRef,
} from '../auth/index.js';
import {
  codeAvailabilityQuerySchema,
  codeAvailabilitySchema,
  codeSuggestionSchema,
  createSchoolBodySchema,
  exportSchoolsQuerySchema,
  listSchoolsQuerySchema,
  LOGO_CONTENT_TYPES,
  SchoolManagementService,
  schoolOptionsSchema,
  schoolPageSchema,
  schoolParamsSchema,
  schoolSchema,
  updateSchoolBodySchema,
} from '../schools/index.js';

import { SchoolManagementPermissions } from './school-management.permissions.js';
import {
  activateSchoolResultSchema,
  deactivateSchoolResultSchema,
  uploadedLogoSchema,
} from './school-management.schemas.js';

/**
 * HTTP layer for school management (ADR 0008): `/api/v1/schools`. Every route needs
 * `schools:manage` (Portal Admin, Organization Admin) and works inside the caller's
 * organization; another organization's school is 404.
 */
export function schoolManagementController(api: ApiRouter, deps: AppDependencies): void {
  const { config, db, audit, integrations, passwordHasher, logger } = deps;
  const schools = new SchoolManagementService({
    db,
    audit,
    storage: integrations.storage,
    logoMaxBytes: config.schools.logoMaxBytes,
    exportMaxRows: config.schools.exportMaxRows,
  });
  const admins = new SchoolAdminAccountsService({
    db,
    audit,
    integrations,
    passwordHasher,
    config,
    logger,
  });

  const tags = ['schools'];
  const security = [{ sessionCookie: [] }];
  const canManage = requireAccess({ allPermissions: [SchoolManagementPermissions.MANAGE] });
  const conflictResponses = { ...standardErrorResponses, 409: errorResponseSchema };
  // Raw image bodies for logo uploads only; the size limit applies while streaming.
  const logoBody = express.raw({
    type: [...LOGO_CONTENT_TYPES],
    limit: config.schools.logoMaxBytes,
  });

  /** The school as a SchoolRef for the auth module, after the tenant check (404 otherwise). */
  async function schoolRef(request: Parameters<typeof authenticate>[0], id: string) {
    const principal = await authenticate(request);
    const school = await schools.statusOf(principal, id);
    const ref: SchoolRef = {
      organizationId: principal.tenant?.organizationId ?? '',
      id: school.id,
      name: school.name,
    };
    return { principal, school, ref };
  }

  // --- collection-level routes (registered before `/:id`) -------------------------------------

  api.get(
    '/options',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Boards, states, grades, statuses, code rules and logo limits for the forms',
        response: { 200: dataResponseSchema(schoolOptionsSchema), ...standardErrorResponses },
      },
    },
    () => ok(schools.options()),
  );

  api.get(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Search, filter, sort and page the schools of the organization',
        query: listSchoolsQuerySchema,
        response: { 200: dataResponseSchema(schoolPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await schools.list(await authenticate(request), request.query)),
  );

  api.get(
    '/export',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The filtered school list as CSV (text/csv attachment)',
        description:
          'Same filters and sort as the list, without paging. Refused (400) above the configured maximum number of rows.',
        query: exportSchoolsQuerySchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      const { csv } = await schools.exportCsv(await authenticate(request), request.query);
      const date = new Date().toISOString().slice(0, 10);
      response
        .status(200)
        .type('text/csv; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="schools-${date}.csv"`)
        .set('Cache-Control', 'no-store')
        .send(csv);
      return undefined;
    },
  );

  api.get(
    '/code-suggestion',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'A school code that is free right now (not reserved)',
        response: { 200: dataResponseSchema(codeSuggestionSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await schools.suggestCode(await authenticate(request))),
  );

  api.get(
    '/code-availability',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Whether a manually entered code is valid and free (advisory; create re-checks)',
        query: codeAvailabilityQuerySchema,
        response: { 200: dataResponseSchema(codeAvailabilitySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await schools.checkCode(await authenticate(request), request.query.code)),
  );

  api.post(
    '/logos',
    {
      preHandler: [canManage, logoBody],
      schema: {
        tags,
        security,
        summary: 'Upload a logo (raw PNG, JPEG or WebP body) and get its reference',
        description:
          'Send the image bytes as the body with Content-Type image/png, image/jpeg or image/webp. The returned id is the `logoId` for create and update.',
        response: {
          201: dataResponseSchema(uploadedLogoSchema),
          413: errorResponseSchema,
          415: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const body: unknown = request.body;
      if (!(body instanceof Buffer)) {
        throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
          message: 'The logo must be a PNG, JPEG or WebP image.',
        });
      }
      const logo = await schools.uploadLogo(await authenticate(request), {
        body,
        declaredType: request.headers['content-type']?.split(';')[0]?.trim().toLowerCase(),
      });
      response.status(201);
      return ok(logo);
    },
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a school (201; 200 when the same requestId already created it)',
        body: createSchoolBodySchema,
        response: {
          200: dataResponseSchema(schoolSchema),
          201: dataResponseSchema(schoolSchema),
          ...conflictResponses,
        },
      },
    },
    async (request, response) => {
      const { school, replayed } = await schools.create(await authenticate(request), request.body);
      response.status(replayed ? 200 : 201);
      return ok(school);
    },
  );

  // --- one school -----------------------------------------------------------------------------

  api.get(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'One school',
        params: schoolParamsSchema,
        response: { 200: dataResponseSchema(schoolSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await schools.get(await authenticate(request), request.params.id)),
  );

  api.patch(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change school details (the code and status are not editable here)',
        params: schoolParamsSchema,
        body: updateSchoolBodySchema,
        response: { 200: dataResponseSchema(schoolSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(await schools.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/deactivate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Deactivate a school and end its School Admins’ access (students are kept)',
        params: schoolParamsSchema,
        response: {
          200: dataResponseSchema(deactivateSchoolResultSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const { principal, ref } = await schoolRef(request, request.params.id);
      const result = await schools.setStatus(principal, ref.id, 'DEACTIVATED');
      // Always run: it is cheap and also closes sessions opened by a concurrent sign-in.
      const revoked = await admins.revokeSchoolSessions(ref);
      if (result.changed) {
        await audit.record({
          action: 'schools.school.deactivated',
          outcome: 'success',
          resource: { type: 'school', id: ref.id },
          tenant: { organizationId: ref.organizationId, schoolId: ref.id },
          metadata: { schoolAdminSessionsRevoked: revoked },
        });
      }
      return ok({ ...result, schoolAdminSessionsRevoked: revoked });
    },
  );

  api.post(
    '/:id/activate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Activate a school again (its School Admins can sign in again)',
        params: schoolParamsSchema,
        response: {
          200: dataResponseSchema(activateSchoolResultSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const principal = await authenticate(request);
      const result = await schools.setStatus(principal, request.params.id, 'ACTIVE');
      if (result.changed) {
        await audit.record({
          action: 'schools.school.activated',
          outcome: 'success',
          resource: { type: 'school', id: request.params.id },
          tenant: {
            organizationId: principal.tenant?.organizationId ?? '',
            schoolId: request.params.id,
          },
        });
      }
      return ok(result);
    },
  );

  api.get(
    '/:id/logo',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The school’s logo image (404 when it has none)',
        params: schoolParamsSchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      const logo = await schools.readLogo(await authenticate(request), request.params.id);
      response
        .status(200)
        .type(logo.contentType)
        .set('Cache-Control', 'private, max-age=300')
        .set('Content-Security-Policy', "default-src 'none'")
        .send(Buffer.from(logo.body));
      return undefined;
    },
  );

  // --- School Admins and invitations -----------------------------------------------------------

  api.get(
    '/:id/admins',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The school’s School Admins with their invitation status',
        params: schoolParamsSchema,
        response: {
          200: dataResponseSchema(schoolAdminSchema.array()),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const { ref } = await schoolRef(request, request.params.id);
      return ok(await admins.list(ref));
    },
  );

  api.post(
    '/:id/admins',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a School Admin for this school and email the invitation',
        description:
          '201 with the admin and the invitation outcome (SENT or FAILED). A failed email does not undo the account; retry it with POST /schools/{id}/admins/{userId}/invitation. 200 with replayed=true when this admin already exists for this school.',
        params: schoolParamsSchema,
        body: createSchoolAdminBodySchema,
        response: {
          200: dataResponseSchema(createSchoolAdminResultSchema),
          201: dataResponseSchema(createSchoolAdminResultSchema),
          ...conflictResponses,
        },
      },
    },
    async (request, response) => {
      const { principal, school, ref } = await schoolRef(request, request.params.id);
      if (school.status !== 'ACTIVE') throw new AppError('SCHOOL_INACTIVE');
      const result = await admins.create(principal.userId, ref, request.body);
      response.status(result.replayed ? 200 : 201);
      return ok(result);
    },
  );

  api.post(
    '/:id/admins/:userId/invitation',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Send the invitation again with a new link (the previous link stops working)',
        params: schoolAdminParamsSchema,
        response: {
          200: dataResponseSchema(schoolAdminSchema),
          ...conflictResponses,
        },
      },
    },
    async (request) => {
      const { principal, school, ref } = await schoolRef(request, request.params.id);
      if (school.status !== 'ACTIVE') throw new AppError('SCHOOL_INACTIVE');
      return ok(await admins.resend(principal.userId, ref, request.params.userId));
    },
  );
}
