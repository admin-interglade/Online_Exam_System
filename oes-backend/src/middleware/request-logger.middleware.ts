import type { Request, RequestHandler } from 'express';

import { operationOf } from '../observability/operations.js';
import type { LogFields } from '../observability/request-context.js';

/** The route template of a request, never the raw URL (no ids, no query string). */
export function routeOf(request: Request): string {
  return request.routeTemplate ?? 'unmatched';
}

/** User, role and business identifiers known when the request ended. */
export function requestFields(request: Request): Record<string, unknown> {
  const principal = request.principal;
  const fields: LogFields = request.opContext?.fields ?? {};
  return {
    ...(principal ? { userId: principal.userId, role: principal.roles[0] } : {}),
    ...fields,
  };
}

/**
 * One line per request, written when the response ends: method, route template, status, duration,
 * user and role (when authenticated) and the attempt/exam ids of the path. No query string and
 * never a request or response body. A client that disconnects first is a WARN.
 */
export function requestLoggerMiddleware(): RequestHandler {
  return (request, response, next) => {
    const startedAt = process.hrtime.bigint();
    response.once('close', () => {
      const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e3) / 1e3;
      const operation = operationOf(request.method, request.routeTemplate);
      const statusCode = response.statusCode;
      const fields = {
        method: request.method,
        route: routeOf(request),
        ...(operation ? { operation } : {}),
        statusCode,
        durationMs,
        ip: request.ip,
        userAgent: request.headers['user-agent'],
        ...requestFields(request),
      };
      if (!response.writableFinished) {
        request.log.warn(fields, 'API request aborted by client');
      } else if (statusCode >= 500) {
        // INFO on purpose: the failure itself is the ERROR line of errorLoggerMiddleware, and the
        // 5xx alert filters on statusCode here, so one failure is not counted twice as an ERROR.
        request.log.info(fields, 'API request completed');
      } else {
        request.log.info(fields, 'API request completed');
      }
    });
    next();
  };
}
