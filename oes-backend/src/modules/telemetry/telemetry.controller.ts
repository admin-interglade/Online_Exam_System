import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { createRateLimiter } from '../../middleware/security.js';

import { clientTelemetryBodySchema, clientTelemetryResponseSchema } from './telemetry.schemas.js';
import { ingestClientMetrics } from './telemetry.service.js';

/**
 * `POST /api/v1/client-telemetry` (docs/apm-tracing-metrics-api.md, decision 8): the browser's
 * aggregated performance timings and error counts. No session is needed (a page load is measured
 * before sign-in), so it is rate limited, small and strictly validated: only allow-listed metric
 * names and labels, never an id, an answer or a question. Nothing is echoed back.
 */
export function clientTelemetryController(api: ApiRouter, deps: AppDependencies): void {
  const limit = createRateLimiter({ windowMs: 60_000, max: 20 });

  api.post(
    '/',
    {
      // PUBLIC: a page load is measured before anyone signs in.
      preHandler: [limit],
      schema: {
        tags: ['telemetry'],
        summary: 'Receive aggregated browser performance metrics',
        body: clientTelemetryBodySchema,
        response: {
          202: dataResponseSchema(clientTelemetryResponseSchema),
          ...standardErrorResponses,
        },
      },
    },
    (request, response) => {
      response.status(202);
      if (!deps.config.observability.clientTelemetryEnabled) return ok({ accepted: 0 });
      return ok({ accepted: ingestClientMetrics(deps.metrics, request.body.metrics) });
    },
  );
}
