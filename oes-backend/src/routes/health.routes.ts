import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

const liveSchema = z.object({ status: z.literal('ok') });
const readySchema = z.object({
  status: z.enum(['ok', 'degraded', 'unavailable']),
  checks: z.array(
    z.object({ name: z.string(), status: z.enum(['ok', 'failed']), durationMs: z.number() }),
  ),
});

/**
 * Operational endpoints, unversioned and outside the API prefix. They are public, return
 * no sensitive detail, and are exempt from rate limiting so probes never get throttled.
 */
export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/health/live',
    {
      config: { rateLimit: false },
      schema: { tags: ['health'], summary: 'Liveness probe', response: { 200: liveSchema } },
    },
    () => ({ status: 'ok' as const }),
  );

  app.get(
    '/health/ready',
    {
      config: { rateLimit: false },
      schema: {
        tags: ['health'],
        summary: 'Readiness probe (dependencies reachable)',
        response: { 200: readySchema, 503: readySchema },
      },
    },
    async (_request, reply) => {
      const report = await app.deps.health.readiness();
      return reply.code(report.status === 'unavailable' ? 503 : 200).send({
        status: report.status,
        checks: [...report.checks],
      });
    },
  );
};
