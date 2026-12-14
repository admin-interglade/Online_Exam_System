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
  eligibilityItemSchema,
  eligibilityListSchema,
  eligibilityParamsSchema,
  examParamsSchema,
  grantBodySchema,
  listQuerySchema,
  revokeBodySchema,
  revokeResultSchema,
  syncResultSchema,
} from './level-eligibility.schemas.js';
import { LevelEligibilityService } from './level-eligibility.service.js';

export function levelEligibilityService(deps: AppDependencies): LevelEligibilityService {
  return new LevelEligibilityService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
    logger: deps.logger.child({ component: 'level-eligibility' }),
  });
}

const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };

/**
 * Next-level eligibility for administrators: `/api/v1/admin/exams/:examId/eligibility`
 * (docs/level-eligibility-api.md). Organization and Portal Admin only, always scoped to their
 * organization (another organization's exam is a 404). Every route also checks the role, because
 * students hold `exams:read`.
 */
export function levelEligibilityAdminController(api: ApiRouter, deps: AppDependencies): void {
  const service = levelEligibilityService(deps);
  const tags = ['level-eligibility'];
  const canRead = requireAccess({ allPermissions: ['exams:read'], anyRole: CENTRAL });
  const canManage = requireAccess({
    allPermissions: ['exams:read', 'exams:manage'],
    anyRole: CENTRAL,
  });

  api.get(
    '/:examId/eligibility',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Students eligible (or not) for an exam of a higher level',
        params: examParamsSchema,
        query: listQuerySchema,
        response: { 200: dataResponseSchema(eligibilityListSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.list(await authenticate(request), request.params.examId, request.query),
      );
    },
  );

  api.post(
    '/:examId/eligibility',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Grant an exceptional eligibility to a student (audited, with a reason)',
        params: examParamsSchema,
        body: grantBodySchema,
        response: { 201: dataResponseSchema(eligibilityItemSchema), ...errors },
      },
    },
    async (request, response) => {
      const item = await service.grant(
        await authenticate(request),
        request.params.examId,
        request.body,
      );
      response.status(201);
      return ok(item);
    },
  );

  api.post(
    '/:examId/eligibility/sync',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create the missing eligibilities of qualified students for this exam',
        description: 'Idempotent: students who already have an eligibility are left as they are.',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(syncResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.sync(await authenticate(request), request.params.examId)),
  );

  api.post(
    '/:examId/eligibility/:eligibilityId/revoke',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Withdraw an eligibility (audited, with a reason)',
        params: eligibilityParamsSchema,
        body: revokeBodySchema,
        response: { 200: dataResponseSchema(revokeResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.revoke(
          await authenticate(request),
          request.params.examId,
          request.params.eligibilityId,
          request.body,
        ),
      ),
  );
}
