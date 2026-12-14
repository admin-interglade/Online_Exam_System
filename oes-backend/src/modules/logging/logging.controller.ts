import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { optionalAuth, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';
import { isValidCorrelationId } from '../../observability/correlation.js';
import { logLevelControllerFor } from '../../observability/log-level.js';
import { runWithCorrelation } from '../../observability/request-context.js';

import {
  clientLogsBodySchema,
  clientLogsResponseSchema,
  logLevelBodySchema,
  logLevelStateSchema,
} from './logging.schemas.js';

const iso = (date: Date | null) => (date ? date.toISOString() : null);

/**
 * `GET|PUT /api/v1/admin/system/log-level`: the runtime log level of this instance
 * (permission `logging:manage`, every change audited, always temporary).
 */
export function logLevelController(api: ApiRouter, deps: AppDependencies): void {
  const tags = ['logging'];
  const guard = requireAccess({ allPermissions: ['logging:manage'] });
  const controller = () => logLevelControllerFor(deps.logger);

  api.get(
    '/',
    {
      preHandler: guard,
      schema: {
        tags,
        summary: 'The log level of this instance',
        response: { 200: dataResponseSchema(logLevelStateSchema), ...standardErrorResponses },
      },
    },
    () => {
      const state = controller().state();
      return ok({
        level: state.level,
        defaultLevel: state.defaultLevel,
        expiresAt: iso(state.expiresAt),
      });
    },
  );

  api.put(
    '/',
    {
      preHandler: guard,
      schema: {
        tags,
        summary: 'Temporarily change the log level of this instance',
        description:
          'The level reverts to the configured LOG_LEVEL after `expiresInMinutes` (default 15, at most 60). Audited.',
        body: logLevelBodySchema,
        response: { 200: dataResponseSchema(logLevelStateSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = controller().set(request.body.level, request.body.expiresInMinutes);
      await deps.audit.record({
        action: 'logging.level.changed',
        outcome: 'success',
        resource: { type: 'logging', id: 'log-level' },
        metadata: {
          from: result.previousLevel,
          to: result.level,
          expiresAt: iso(result.expiresAt),
        },
      });
      request.log.warn(
        { operation: 'logging.level.changed', from: result.previousLevel, to: result.level },
        'log level changed',
      );
      return ok({
        level: result.level,
        defaultLevel: result.defaultLevel,
        expiresAt: iso(result.expiresAt),
      });
    },
  );
}

/**
 * `POST /api/v1/client-logs`: warn/error events from the browser logger. The session is optional
 * (a failed login has none). The server re-sanitizes every entry and writes it with
 * `service: oes-frontend`, `source: browser`, so one correlation id search finds browser, API,
 * queue and worker lines together. Rate limited, small, never echoes anything back.
 */
export function clientLogsController(api: ApiRouter, deps: AppDependencies): void {
  const limit = createRateLimiter({ windowMs: 60_000, max: 30 });

  api.post(
    '/',
    {
      // PUBLIC: the browser reports failures that happen before sign-in too.
      preHandler: [limit, optionalAuth],
      schema: {
        tags: ['logging'],
        summary: 'Receive structured log entries from the browser',
        body: clientLogsBodySchema,
        response: { 202: dataResponseSchema(clientLogsResponseSchema), ...standardErrorResponses },
      },
    },
    (request, response) => {
      const principal = request.principal;
      for (const entry of request.body.entries) {
        const correlationId = isValidCorrelationId(entry.correlationId)
          ? entry.correlationId
          : request.correlationId;
        runWithCorrelation(
          {
            correlationId,
            requestId: request.id,
            service: 'oes-frontend',
            fields: {
              ...(principal ? { userId: principal.userId, role: principal.roles[0] } : {}),
              ...(entry.attemptId ? { attemptId: entry.attemptId } : {}),
              ...(entry.operation ? { operation: entry.operation } : {}),
            },
          },
          () => {
            const logger = deps.logger;
            if (!logger.isLevelEnabled(entry.level)) return;
            logger[entry.level](
              {
                source: 'browser',
                ...(entry.route ? { route: entry.route.split('?')[0] } : {}),
                ...(entry.errorCode ? { errorCode: entry.errorCode } : {}),
                ...(entry.timestamp ? { clientTimestamp: entry.timestamp } : {}),
                ...(entry.details ? { details: entry.details } : {}),
              },
              entry.message,
            );
          },
        );
      }
      response.status(202);
      return ok({ accepted: request.body.entries.length });
    },
  );
}
