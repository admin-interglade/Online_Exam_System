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
  createExamBodySchema,
  examConfigurationSchema,
  examParamsSchema,
  updateExamBodySchema,
} from './admin-exams.schemas.js';
import { AdminExamsService } from './admin-exams.service.js';

/** `exams:read` / `exams:manage` exist in the OES-1 matrix; students hold `exams:read` too. */
const ExamConfigPermissions = { READ: 'exams:read', MANAGE: 'exams:manage' } as const;
const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/** Exam configuration for Portal Admins: `/api/v1/admin/exams` (R20, R21, R22). */
export function adminExamsController(api: ApiRouter, deps: AppDependencies): void {
  const exams = new AdminExamsService({ db: deps.db, audit: deps.audit });
  const tags = ['admin-exams'];
  const security = [{ sessionCookie: [] }];
  // Students hold exams:read, so the admin routes also require an admin role.
  const canRead = requireAccess({
    allPermissions: [ExamConfigPermissions.READ],
    anyRole: CENTRAL_ADMINS,
  });
  const canManage = requireAccess({
    allPermissions: [ExamConfigPermissions.READ, ExamConfigPermissions.MANAGE],
    anyRole: CENTRAL_ADMINS,
  });
  const conflicts = { 409: errorResponseSchema, ...standardErrorResponses };

  // R20
  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'An exam’s configuration, including its age eligibility (R20)',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(examConfigurationSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await exams.get(await authenticate(request), request.params.id)),
  );

  // R21
  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a DRAFT exam with its age eligibility (R21)',
        body: createExamBodySchema,
        response: { 201: dataResponseSchema(examConfigurationSchema), ...conflicts },
      },
    },
    async (request, response) => {
      const created = await exams.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  // R22
  api.put(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change an exam’s configuration; only the fields sent change (R22)',
        params: examParamsSchema,
        body: updateExamBodySchema,
        response: { 200: dataResponseSchema(examConfigurationSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await exams.update(await authenticate(request), request.params.id, request.body)),
  );
}
