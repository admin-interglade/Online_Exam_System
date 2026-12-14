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
  grantBodySchema,
  grantSchema,
  ruleBodySchema,
  ruleQuerySchema,
  ruleSavedSchema,
  ruleWithHistorySchema,
} from './reattempt.schemas.js';
import { ReattemptService } from './reattempt.service.js';

export const ReattemptAdminPermissions = {
  READ: 'reattempt-rules:read',
  MANAGE: 'reattempt-rules:manage',
} as const;

const tags = ['reattempt'];
const security = [{ sessionCookie: [] }];

export function adminReattemptService(deps: AppDependencies): ReattemptService {
  return new ReattemptService({
    db: deps.db,
    audit: deps.audit,
    logger: deps.logger.child({ component: 'reattempt' }),
    gateway: deps.integrations.payments,
    timeZone: deps.config.publicSite.timeZone,
  });
}

/**
 * Level 1 re-attempt rules and approvals for administrators:
 * `/api/v1/admin/exams/level-1/reattempt-rules|reattempt-grants` (docs/reattempt-api.md). The
 * organization comes from the session only.
 */
export function reattemptAdminController(api: ApiRouter, deps: AppDependencies): void {
  const service = adminReattemptService(deps);
  const read = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
    allPermissions: [ReattemptAdminPermissions.READ],
  });
  const manage = requireAccess({
    anyRole: [ROLES.PORTAL_ADMIN],
    allPermissions: [ReattemptAdminPermissions.MANAGE],
  });

  api.get(
    '/reattempt-rules',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'The active Level 1 re-attempt rule (and every version with ?history=true)',
        description:
          '`?examId` reads one exam’s own rule (falling back to the level rule, then the defaults); `source` says which applied.',
        query: ruleQuerySchema,
        response: { 200: dataResponseSchema(ruleWithHistorySchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.getRule(await authenticate(request), request.query));
    },
  );

  api.put(
    '/reattempt-rules',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Set the re-attempt rule: closes the current version and adds the next one',
        description:
          'Always 200; `changed` is false when nothing differs from the active version (no new version). 400 with `details[]` for invalid values.',
        body: ruleBodySchema,
        response: { 200: dataResponseSchema(ruleSavedSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.putRule(await authenticate(request), request.body)),
  );

  api.post(
    '/reattempt-grants',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Approve a student’s re-attempt (for rules without automatic eligibility)',
        description: '201 when created, 200 when the student already has an active approval.',
        body: grantBodySchema,
        response: {
          200: dataResponseSchema(grantSchema),
          201: dataResponseSchema(grantSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const result = await service.grant(await authenticate(request), request.body);
      response.status(result.created ? 201 : 200);
      return ok(result.grant);
    },
  );

  api.delete(
    '/reattempt-grants',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Withdraw a student’s re-attempt approval',
        body: grantBodySchema,
        response: {
          200: dataResponseSchema(grantSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await service.revoke(await authenticate(request), request.body)),
  );
}
