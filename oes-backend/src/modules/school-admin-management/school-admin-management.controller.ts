import { z } from 'zod';

import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import {
  auditHistorySchema,
  createSchoolAdminAccountBodySchema,
  listSchoolAdminsQuerySchema,
  passwordResetTriggerResultSchema,
  requireScope,
  schoolAdminAccountPageSchema,
  schoolAdminAccountSchema,
  schoolAdminIdParamsSchema,
  SchoolAdminManagementService,
  statusChangeBodySchema,
  statusChangeResultSchema,
  updateSchoolAdminAccountBodySchema,
} from '../auth/index.js';

/** `schools:manage` (Portal Admin, Organization Admin) covers School Admin accounts too. */
const MANAGE = 'schools:manage';

const createResultSchema = z
  .object({ account: schoolAdminAccountSchema, replayed: z.boolean() })
  .meta({ id: 'CreateSchoolAdminAccountResult' });

/**
 * HTTP layer for School Admin management (ADR 0009). Every route needs `schools:manage` and only
 * reaches School Admins of the caller's organization (404 otherwise). A `schoolId` in a body is
 * checked by the scope guard (403, audited, for another organization's school).
 */
export function schoolAdminManagementController(api: ApiRouter, deps: AppDependencies): void {
  const service = new SchoolAdminManagementService({
    db: deps.db,
    audit: deps.audit,
    integrations: deps.integrations,
    passwordHasher: deps.passwordHasher,
    config: deps.config,
    logger: deps.logger,
  });
  const tags = ['school-admins'];
  const security = [{ sessionCookie: [] }];
  const canManage = requireAccess({ allPermissions: [MANAGE] });
  const schoolInBody = requireScope({ schoolId: { in: 'body', name: 'schoolId' } });
  const conflictResponses = { ...standardErrorResponses, 409: errorResponseSchema };

  api.get(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Search School Admins of the organization (name or email, school, status)',
        query: listSchoolAdminsQuerySchema,
        response: {
          200: dataResponseSchema(schoolAdminAccountPageSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await service.list(await authenticate(request), request.query)),
  );

  api.post(
    '/',
    {
      preHandler: [canManage, schoolInBody],
      schema: {
        tags,
        security,
        summary: 'Create a School Admin for a school and email the invitation',
        description:
          '201, or 200 with replayed=true when this admin already exists for this school. A school may have several School Admins.',
        body: createSchoolAdminAccountBodySchema,
        response: {
          200: dataResponseSchema(createResultSchema),
          201: dataResponseSchema(createResultSchema),
          ...conflictResponses,
        },
      },
    },
    async (request, response) => {
      const result = await service.create(await authenticate(request), request.body);
      response.status(result.replayed ? 200 : 201);
      return ok(result);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'One School Admin account',
        params: schoolAdminIdParamsSchema,
        response: { 200: dataResponseSchema(schoolAdminAccountSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.get(await authenticate(request), request.params.id)),
  );

  api.patch(
    '/:id',
    {
      preHandler: [canManage, schoolInBody],
      schema: {
        tags,
        security,
        summary:
          'Change name, email, mobile, username or school (role and status are not editable here)',
        params: schoolAdminIdParamsSchema,
        body: updateSchoolAdminAccountBodySchema,
        response: { 200: dataResponseSchema(schoolAdminAccountSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(await service.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/deactivate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Deactivate the account: sign-in is refused and its sessions end at once',
        params: schoolAdminIdParamsSchema,
        body: statusChangeBodySchema,
        response: { 200: dataResponseSchema(statusChangeResultSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.deactivate(
          await authenticate(request),
          request.params.id,
          request.body.reason,
        ),
      ),
  );

  api.post(
    '/:id/reactivate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Reactivate the account (`access` tells whether it can sign in yet)',
        params: schoolAdminIdParamsSchema,
        body: statusChangeBodySchema,
        response: { 200: dataResponseSchema(statusChangeResultSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.reactivate(
          await authenticate(request),
          request.params.id,
          request.body.reason,
        ),
      ),
  );

  api.post(
    '/:id/password-reset',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Email the account a password reset link (the normal reset workflow)',
        description:
          '409 when the account cannot use a reset (deactivated, school deactivated, invitation not accepted). 429 when a reset was sent recently. The link and token are never returned.',
        params: schoolAdminIdParamsSchema,
        response: {
          200: dataResponseSchema(passwordResetTriggerResultSchema),
          ...conflictResponses,
        },
      },
    },
    async (request) =>
      ok(await service.triggerPasswordReset(await authenticate(request), request.params.id)),
  );

  api.post(
    '/:id/invitation',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Send the invitation again with a new link',
        params: schoolAdminIdParamsSchema,
        response: { 200: dataResponseSchema(schoolAdminAccountSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(await service.resendInvitation(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/history',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Administrative history of the account (newest first, up to 100 entries)',
        params: schoolAdminIdParamsSchema,
        response: { 200: dataResponseSchema(auditHistorySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.history(await authenticate(request), request.params.id)),
  );
}
