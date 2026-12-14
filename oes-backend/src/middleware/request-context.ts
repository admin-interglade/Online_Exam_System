import { context as otelContext, trace } from '@opentelemetry/api';
import type { RequestHandler } from 'express';

import { runWithRequestContext } from '../observability/request-context.js';

/**
 * Opens the async context for the rest of the pipeline, so guards, handlers, services, audit,
 * the queue and the logger all see the correlation id, request id and principal. It runs after
 * body parsing because stream callbacks do not reliably carry async context. The ids themselves
 * are assigned earlier by `correlationMiddleware` (correlation.middleware.ts).
 */
export const requestContext: RequestHandler = (request, _response, next) => {
  const context = {
    correlationId: request.correlationId,
    requestId: request.id,
    ip: request.ip ?? request.socket.remoteAddress ?? 'unknown',
    userAgent: request.headers['user-agent'],
    principal: request.principal,
    log: request.log,
  };
  request.opContext = context;
  // The request's trace span becomes the active span here too, for the same reason: body parsing
  // loses the async context, so everything downstream (services, queries, queue) is opened below it.
  const span = request.otelSpan;
  if (span) {
    otelContext.with(trace.setSpan(otelContext.active(), span), () =>
      runWithRequestContext(context, next),
    );
    return;
  }
  runWithRequestContext(context, next);
};
