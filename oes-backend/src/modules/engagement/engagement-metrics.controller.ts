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
  metricsQuerySchema,
  metricsRefreshBodySchema,
  metricsRefreshResultSchema,
  metricsResponseSchema,
} from './engagement.schemas.js';
import { engagementMetrics, EngagementPermissions } from './engagement.wiring.js';

const tags = ['engagement'];
const security = [{ sessionCookie: [] }];

/**
 * Engagement metrics: `/api/v1/admin/engagement/metrics` (docs/engagement-campaigns-api.md).
 * Counts and rates only, read from the daily summary table.
 */
export function engagementMetricsController(api: ApiRouter, deps: AppDependencies): void {
  const service = engagementMetrics(deps);
  const roles = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
  const read = requireAccess({
    anyRole: roles,
    allPermissions: [EngagementPermissions.METRICS_READ],
  });
  const manage = requireAccess({
    anyRole: roles,
    allPermissions: [EngagementPermissions.CAMPAIGNS_MANAGE],
  });

  api.get(
    '/metrics',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Engagement totals, by channel, by campaign and by day',
        description:
          '`from`/`to` are dates in the organization time zone (default: the last 30 days, at most 366). With `groupBy` only that breakdown is filled. Rates are percentages with two decimals, 0 when there is nothing to divide by.',
        query: metricsQuerySchema,
        response: { 200: metricsResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return service.metrics(await authenticate(request), request.query);
    },
  );

  api.post(
    '/metrics/refresh',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Recompute the daily summary now (it is also refreshed by the scheduled job)',
        body: metricsRefreshBodySchema,
        response: {
          200: dataResponseSchema(metricsRefreshResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await service.refresh(await authenticate(request), request.body)),
  );
}
