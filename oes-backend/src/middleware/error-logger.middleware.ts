import type { ErrorRequestHandler } from 'express';

import { toErrorResponse } from './error-handler.js';
import { requestFields, routeOf } from './request-logger.middleware.js';

/**
 * Writes one structured line for every error that reaches the end of the pipeline, then passes
 * it on to `errorHandler` (which only builds the response). 5xx are ERROR with the full error and
 * cause chain (the stack stays in the logs: it is never in the response); 4xx are INFO with the
 * code, so a wave of client errors is searchable without paging anyone.
 */
export const errorLoggerMiddleware: ErrorRequestHandler = (error: unknown, request, _res, next) => {
  try {
    const result = toErrorResponse(error, request.correlationId, request.id);
    const fields = {
      method: request.method,
      route: routeOf(request),
      statusCode: result.statusCode,
      errorCode: result.body.error.code,
      errorType: error instanceof Error ? error.constructor.name : typeof error,
      ...requestFields(request),
    };
    if (result.statusCode >= 500) request.log.error({ ...fields, err: error }, 'request failed');
    else request.log.info(fields, 'request rejected');
  } catch {
    // Logging must never change what the caller gets.
  }
  next(error);
};
