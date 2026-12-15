import { createHash, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

import type { AppDependencies } from '../app.js';
import { AppError } from '../common/errors/app-error.js';
import type { ApiRouter } from '../common/http/api-router.js';
import type { ReadinessReport } from '../observability/health.js';

const liveSchema = z.object({ status: z.literal('ok') });
const dependencyStatus = z.enum(['healthy', 'unhealthy', 'disabled']);
const readySchema = z.object({
  status: z.enum(['ok', 'degraded', 'unavailable']),
  checks: z.array(
    z.object({ name: z.string(), status: z.enum(['ok', 'failed']), durationMs: z.number() }),
  ),
  /** The dependencies of docs/apm-tracing-metrics-api.md: pass or fail only, no detail. */
  dependencies: z.object({
    database: dependencyStatus,
    redis: dependencyStatus,
    queue: dependencyStatus,
  }),
});

const redisSchema = z.object({
  status: z.enum(['healthy', 'unhealthy', 'disabled']),
  latencyMs: z.number().nullable(),
});

/** The body of `/health/ready`: status, each check's pass or fail, and the three dependencies. */
export function readinessBody(report: ReadinessReport) {
  const dependency = (name: string) => {
    const check = report.checks.find((item) => item.name === name);
    if (!check) return 'disabled' as const;
    return check.status === 'ok' ? ('healthy' as const) : ('unhealthy' as const);
  };
  return {
    status: report.status,
    checks: [...report.checks],
    dependencies: {
      database: dependency('database'),
      redis: dependency('redis'),
      queue: dependency('queue'),
    },
  };
}

export const INTERNAL_HEALTH_TOKEN_HEADER = 'x-internal-health-token';

function tokenMatches(expected: string, given: string | undefined): boolean {
  if (given === undefined) return false;
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(given).digest();
  return timingSafeEqual(a, b);
}

/**
 * Operational endpoints, unversioned and outside the API prefix. They are public, return
 * no sensitive detail, and are exempt from rate limiting (see middleware/security.ts) so
 * probes never get throttled.
 */
export function healthRoutes(api: ApiRouter, deps: AppDependencies): void {
  // INTERNAL: monitoring only. Needs INTERNAL_HEALTH_TOKEN in the X-Internal-Health-Token header;
  // without a configured token it answers only outside staging/production. Any other caller gets
  // a 404, so the endpoint is invisible publicly. The body is status and latency only.
  api.get(
    '/health/redis',
    {
      schema: {
        tags: ['health'],
        summary: 'Redis connectivity and latency (internal monitoring only)',
        response: { 200: redisSchema, 503: redisSchema },
      },
    },
    async (request, response) => {
      const token = deps.config.cache.internalHealthToken;
      const header = request.headers[INTERNAL_HEALTH_TOKEN_HEADER];
      const allowed = token
        ? tokenMatches(token, typeof header === 'string' ? header : undefined)
        : !deps.config.isDeployed;
      if (!allowed) throw AppError.notFound('route');
      const result = await deps.cache.healthCheck();
      response.status(result.status === 'unhealthy' ? 503 : 200);
      return result;
    },
  );

  api.get(
    '/health/live',
    { schema: { tags: ['health'], summary: 'Liveness probe', response: { 200: liveSchema } } },
    () => ({ status: 'ok' as const }),
  );

  api.get(
    '/health/ready',
    {
      schema: {
        tags: ['health'],
        summary: 'Readiness probe (dependencies reachable)',
        response: { 200: readySchema, 503: readySchema },
      },
    },
    async (_request, response) => {
      const report = await deps.health.readiness();
      response.status(report.status === 'unavailable' ? 503 : 200);
      return readinessBody(report);
    },
  );
}
