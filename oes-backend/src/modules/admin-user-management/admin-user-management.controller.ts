import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import {
  AdminAccountsService,
  adminStatusChangeBodySchema,
  adminStatusChangeResultSchema,
  adminUserIdParamsSchema,
  adminUserPageSchema,
  adminUserSchema,
  adminUsersNoQuerySchema,
  auditHistorySchema,
  inviteAdminUserBodySchema,
  inviteAdminUserResultSchema,
  listAdminUsersQuerySchema,
  passwordResetTriggerResultSchema,
  updateAdminUserBodySchema,
} from '../auth/index.js';

/**
 * HTTP layer for Portal Admin and Organization Admin account management (ADR 0017):
 * `/api/v1/admin-users/*`. Organization Admins only (`users:manage`); the organization comes
 * from the session, and another organization's account is a 404.
 */
export function adminUserManagementController(api: ApiRouter, deps: AppDependencies): void {
  const service = new AdminAccountsService({
    db: deps.db,
    audit: deps.audit,
    integrations: deps.integrations,
    passwordHasher: deps.passwordHasher,
    config: deps.config,
    logger: deps.logger,
  });
  const tags = ['admin-users'];
  const security = [{ sessionCookie: [] }];
  const canManage = requireAccess({
    anyRole: [ROLES.ORGANIZATION_ADMIN],
    allPermissions: ['users:manage'],
  });
  const conflictResponses = { ...standardErrorResponses, 409: errorResponseSchema };

  api.get(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Search Portal Admins and Organization Admins (name or email, role, status)',
        query: listAdminUsersQuerySchema,
        response: { 200: dataResponseSchema(adminUserPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.list(await authenticate(request), request.query)),
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Invite a Portal Admin or Organization Admin (the invitation link is emailed)',
        description:
          '201, or 200 with replayed=true when this exact invitation already exists. 409 ACCOUNT_ALREADY_EXISTS when the email or mobile number belongs to another account.',
        query: adminUsersNoQuerySchema,
        body: inviteAdminUserBodySchema,
        response: {
          200: dataResponseSchema(inviteAdminUserResultSchema),
          201: dataResponseSchema(inviteAdminUserResultSchema),
          ...conflictResponses,
        },
      },
    },
    async (request, response) => {
      const result = await service.invite(await authenticate(request), request.body);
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
        summary: 'One administrator account with its invitation and allowed actions',
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
        response: { 200: dataResponseSchema(adminUserSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.get(await authenticate(request), request.params.id)),
  );

  api.patch(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change the name or role; email and mobile only until the invitation is accepted',
        description:
          '409 LAST_ORGANIZATION_ADMIN when the role change would leave no Organization Admin who can sign in.',
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
        body: updateAdminUserBodySchema,
        response: { 200: dataResponseSchema(adminUserSchema), ...conflictResponses },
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
        description:
          '409 LAST_ORGANIZATION_ADMIN for the only Organization Admin who can sign in (also for oneself).',
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
        body: adminStatusChangeBodySchema,
        response: { 200: dataResponseSchema(adminStatusChangeResultSchema), ...conflictResponses },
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
        summary: 'Reactivate the account (`status` tells whether it can sign in yet)',
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
        body: adminStatusChangeBodySchema,
        response: {
          200: dataResponseSchema(adminStatusChangeResultSchema),
          ...standardErrorResponses,
        },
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
          '409 when the account cannot use a reset (deactivated, invitation not accepted). 429 when a reset was sent recently. The link and token are never returned.',
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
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
        summary: 'Send the invitation again with a new link (the old link stops working)',
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
        response: { 200: dataResponseSchema(adminUserSchema), ...conflictResponses },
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
        params: adminUserIdParamsSchema,
        query: adminUsersNoQuerySchema,
        response: { 200: dataResponseSchema(auditHistorySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.history(await authenticate(request), request.params.id)),
  );
}
