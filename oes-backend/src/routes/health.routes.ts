import { z } from 'zod';

import type { AppDependencies } from '../app.js';
import type { ApiRouter } from '../common/http/api-router.js';

const liveSchema = z.object({ status: z.literal('ok') });
const readySchema = z.object({
  status: z.enum(['ok', 'degraded', 'unavailable']),
  checks: z.array(
    z.object({ name: z.string(), status: z.enum(['ok', 'failed']), durationMs: z.number() }),
  ),
});

/**
 * Operational endpoints, unversioned and outside the API prefix. They are public, return
 * no sensitive detail, and are exempt from rate limiting (see middleware/security.ts) so
 * probes never get throttled.
 */
export function healthRoutes(api: ApiRouter, deps: AppDependencies): void {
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
      return { status: report.status, checks: [...report.checks] };
    },
  );
}
