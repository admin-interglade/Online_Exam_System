import type { AppDependencies } from '../../app.js';
import { cacheTtlPolicy } from '../../common/cache/index.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  cacheReadinessSchema,
  cacheStatsSchema,
  examCacheParamsSchema,
} from './exam-paper-cache.schemas.js';
import { ExamPaperCacheService } from './exam-paper-cache.service.js';

export function examPaperCacheService(deps: AppDependencies): ExamPaperCacheService {
  return new ExamPaperCacheService({
    db: deps.db,
    cache: deps.cache,
    ttl: cacheTtlPolicy(deps.config),
    audit: deps.audit,
    logger: deps.logger.child({ component: 'exam-paper-prewarm' }),
    metrics: deps.metrics,
    options: deps.config.cache.prewarm,
  });
}

const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/**
 * Exam cache readiness for administrators: `/api/v1/admin/exam-cache` (docs/caching.md).
 * The exam is looked up inside the caller's organization (another tenant's exam is a 404).
 */
export function examPaperCacheController(api: ApiRouter, deps: AppDependencies): void {
  const service = examPaperCacheService(deps);
  const tags = ['exam-cache'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/exams/:examId',
    {
      preHandler: requireAccess({ allPermissions: ['exams:read'], anyRole: CENTRAL }),
      schema: {
        tags,
        security,
        summary: 'Pre-warming status of an exam: expected, generated and cached papers',
        params: examCacheParamsSchema,
        response: { 200: dataResponseSchema(cacheReadinessSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await service.readiness(await authenticate(request), request.params.examId)),
  );

  api.post(
    '/exams/:examId/prewarm',
    {
      preHandler: requireAccess({ allPermissions: ['exams:manage'], anyRole: CENTRAL }),
      schema: {
        tags,
        security,
        summary: 'Prepare (or retry preparing) the papers of an exam now',
        params: examCacheParamsSchema,
        response: { 200: dataResponseSchema(cacheReadinessSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await service.request(await authenticate(request), request.params.examId)),
  );

  api.get(
    '/stats',
    {
      preHandler: requireAccess({ allPermissions: ['configuration:read'], anyRole: CENTRAL }),
      schema: {
        tags,
        security,
        summary: "This instance's cache hit/miss counters per category and Redis health",
        response: { 200: dataResponseSchema(cacheStatsSchema), ...standardErrorResponses },
      },
    },
    async () => ok(await service.stats()),
  );
}
