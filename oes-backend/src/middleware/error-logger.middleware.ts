import type { ErrorRequestHandler, Request } from 'express';

import { classifyComponent } from '../error-tracking/error-context.js';
import { captureError, operationOfError } from '../error-tracking/error-tracker.js';
import { M } from '../observability/metric-names.js';
import { getMetrics } from '../observability/metrics.js';
import { runWithRequestContext } from '../observability/request-context.js';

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
    if (result.body.error.code === 'VALIDATION_FAILED') {
      getMetrics().increment(M.validationFailure, { route: routeOf(request) });
    }
    if (result.statusCode >= 500) {
      // Reported once (the error is marked); the log line carries the event id, so the log and
      // the issue point at each other (docs/error-tracking-api.md decision 6).
      const sentryEventId = trackServerError(error, request, fields);
      request.log.error(
        { ...fields, err: error, ...(sentryEventId ? { sentryEventId, errorTracked: true } : {}) },
        'request failed',
      );
    } else {
      request.log.info(fields, 'request rejected');
      trackSecurityEvent(result.body.error.code, request, fields);
    }
  } catch {
    // Logging must never change what the caller gets.
  }
  next(error);
};

/** Codes of the security events that are worth a (throttled) warning, not every 4xx. */
const SECURITY_CODES: ReadonlySet<string> = new Set(['FORBIDDEN', 'ACCOUNT_LOCKED', 'CAPTCHA_FAILED']);

/**
 * A denied or locked-out request is a security signal: a WARNING, at most once a minute per
 * route and code, so a scan or a brute force shows up without flooding the tracker. Ordinary 4xx
 * (validation, 401, 404, 409, 429) are never reported (docs/error-tracking-api.md decision 3).
 */
function trackSecurityEvent(code: string, request: Request, fields: Record<string, unknown>): void {
  if (!SECURITY_CODES.has(code)) return;
  try {
    const report = () =>
      captureError(new SecurityEvent(code), {
        level: 'warning',
        component: 'security',
        operation: `auth.${code.toLowerCase()}`,
        route: fields.route as string,
        method: fields.method as string,
        statusCode: fields.statusCode as number,
        errorCode: code,
        throttlePerMinute: 1,
      });
    if (request.opContext) runWithRequestContext(request.opContext, report);
    else report();
  } catch {
    // Reporting never changes the response.
  }
}

/** A message-only error: groups by code, carries no stack worth reading. */
class SecurityEvent extends Error {
  constructor(code: string) {
    super(`security event ${code}`);
    this.name = 'SecurityEvent';
  }
}

/** Reports a 5xx / unexpected error with the safe context of the request. Never throws. */
function trackServerError(
  error: unknown,
  request: Request,
  fields: Record<string, unknown>,
): string | undefined {
  try {
    const { component, provider } = classifyComponent(error);
    const operation = operationOfError(error) ?? (fields.operation as string | undefined);
    const report = () =>
      captureError(error, {
        level: 'error',
        component,
        ...(provider ? { provider } : {}),
        ...(operation ? { operation } : {}),
        route: fields.route as string,
        method: fields.method as string,
        statusCode: fields.statusCode as number,
        errorCode: fields.errorCode as string,
      });
    // The error middleware may run outside the request's async context: reopen it.
    return request.opContext ? runWithRequestContext(request.opContext, report) : report();
  } catch {
    return undefined;
  }
}
