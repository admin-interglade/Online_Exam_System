import type { RequestHandler } from 'express';

import type { AppDependencies } from '../app.js';
import { HEADERS } from '../common/constants/headers.js';
import { resolveCorrelationId, resolveRequestId } from '../observability/correlation.js';
import { bindLogger } from '../observability/logger.js';

/**
 * First middleware (docs/structured-logging-api.md):
 *
 * - `X-Correlation-ID` in: kept when it is valid (8 to 64 log-safe characters), otherwise a new
 *   `cor_` id is generated. The business operation keeps one id across many requests.
 * - `X-Request-Id`: this request's own id (the caller's when log-safe, else a new `req_` id).
 * - both ids are returned in the response headers and attached to the request's logger; the async
 *   context (`requestContext`, below) carries them to every service, queue message and log line.
 */
export function correlationMiddleware(deps: AppDependencies): RequestHandler {
  return (request, response, next) => {
    request.correlationId = resolveCorrelationId(request.headers[HEADERS.CORRELATION_ID]);
    request.id = resolveRequestId(request.headers[HEADERS.REQUEST_ID]);
    request.log = bindLogger(deps.logger, {
      correlationId: request.correlationId,
      requestId: request.id,
    });
    request.deps = deps;
    request.principal = null;
    response.setHeader(HEADERS.CORRELATION_ID, request.correlationId);
    response.setHeader(HEADERS.REQUEST_ID, request.id);
    next();
  };
}
