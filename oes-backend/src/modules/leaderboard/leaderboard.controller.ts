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
import { createRateLimiter } from '../../middleware/security.js';

import {
  calculateResultSchema,
  examParamsSchema,
  leaderboardQuerySchema,
  leaderboardSchema,
  optionsQuerySchema,
  optionsSchema,
  publishBodySchema,
  rulesSchema,
  saveRulesBodySchema,
  statusSchema,
} from './leaderboard.schemas.js';
import { LeaderboardService } from './leaderboard.service.js';

export function leaderboardService(deps: AppDependencies): LeaderboardService {
  return new LeaderboardService({
    db: deps.db,
    audit: deps.audit,
    settings: deps.tenantSettings,
    cache: deps.cache,
    cacheTtlSeconds: deps.config.cache.ttlSeconds.leaderboard,
    timeZone: deps.config.publicSite.timeZone,
    logger: deps.logger.child({ component: 'leaderboard' }),
  });
}

const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };
const CENTRAL = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];
const NO_STORE = 'private, no-store';
const tags = ['leaderboard'];

/** `/api/v1/student/leaderboard`: published rankings, read-only. */
export function studentLeaderboardController(api: ApiRouter, deps: AppDependencies): void {
  const service = leaderboardService(deps);
  const student = requireAccess({ allPermissions: ['results:read'], anyRole: [ROLES.STUDENT] });
  // Per account, after authentication: students of one school share a network address.
  const limit = createRateLimiter({
    ...deps.config.leaderboard.rateLimit,
    key: (request) => request.principal?.userId,
  });

  api.get(
    '/',
    {
      preHandler: [student, limit],
      schema: {
        tags,
        security,
        summary: 'A page of a published leaderboard, with your own position',
        description:
          'Without examCycleId/level: the latest published leaderboard you are ranked in. 409 LEADERBOARD_NOT_PUBLISHED before publication; 400 LEADERBOARD_FILTER_INVALID for a filter value that has no ranked student, or a SCHOOL/CATEGORY/REGION scope without its value when you are not ranked yourself. `limit` is an alias of `pageSize` (max 100).',
        query: leaderboardQuerySchema,
        response: { 200: dataResponseSchema(leaderboardSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.leaderboard(await authenticate(request), request.query));
    },
  );

  api.get(
    '/options',
    {
      preHandler: [student, limit],
      schema: {
        tags,
        security,
        summary: 'Published leaderboards and the filter values of the selected one',
        query: optionsQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.options(await authenticate(request), request.query));
    },
  );
}

/** `/api/v1/admin/exams/:examId/leaderboard/*` (Organization and Portal Admin). */
export function adminLeaderboardController(api: ApiRouter, deps: AppDependencies): void {
  const service = leaderboardService(deps);
  const canRead = requireAccess({ allPermissions: ['results:read'], anyRole: CENTRAL });
  const canManage = requireAccess({
    allPermissions: ['results:read', 'results:publish'],
    anyRole: CENTRAL,
  });

  api.get(
    '/:examId/leaderboard/rules',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: "The tie-breaking rules of the exam's level (defaults while none is saved)",
        params: examParamsSchema,
        response: { 200: dataResponseSchema(rulesSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.rules(await authenticate(request), request.params.examId));
    },
  );

  api.put(
    '/:examId/leaderboard/rules',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: "Save the level's tie-breaking rules as a new version",
        description:
          'Applies to the next calculation only; calculated and published rankings keep their rules. 409 LEADERBOARD_RULES_CONFLICT when `ruleVersion` is not the current version.',
        params: examParamsSchema,
        body: saveRulesBodySchema,
        response: { 200: dataResponseSchema(rulesSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.saveRules(await authenticate(request), request.params.examId, request.body)),
  );

  api.post(
    '/:examId/leaderboard/calculate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: "Calculate a new ranking version of the exam's level and cycle",
        description:
          '409 LEADERBOARD_NO_RESULTS, LEADERBOARD_CALCULATION_IN_PROGRESS or LEADERBOARD_CYCLE_UNKNOWN. The new version is not visible to students until published.',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(calculateResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.calculate(await authenticate(request), request.params.examId)),
  );

  api.get(
    '/:examId/leaderboard/status',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Calculation and publication status of the leaderboard',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(statusSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.status(await authenticate(request), request.params.examId));
    },
  );

  api.post(
    '/:examId/leaderboard/publish',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Publish the reviewed ranking version to students',
        description:
          '409 LEADERBOARD_VERSION_CONFLICT unless `rankingVersion` is the latest COMPLETED version with no published result changed since. Publishing the published version again changes nothing.',
        params: examParamsSchema,
        body: publishBodySchema,
        response: { 200: dataResponseSchema(statusSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.publish(await authenticate(request), request.params.examId, request.body)),
  );
}
