import type { ErrorRequestHandler, Request, RequestHandler } from 'express';

import {
  AppError,
  DEFAULT_MESSAGES,
  type ErrorCode,
  type ErrorDetail,
} from '../common/errors/app-error.js';
import type { ErrorResponseBody } from '../common/http/response.js';
import { isProviderError } from '../integrations/errors.js';

const CODE_BY_STATUS: Readonly<Record<number, ErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

export interface ErrorResponse {
  readonly statusCode: number;
  readonly body: ErrorResponseBody;
  readonly headers: Readonly<Record<string, string>>;
}

function body(
  code: ErrorCode,
  message: string,
  correlationId: string,
  requestId: string | undefined,
  details?: readonly ErrorDetail[],
) {
  return {
    error: {
      code,
      message,
      correlationId,
      ...(requestId ? { requestId } : {}),
      ...(details && details.length > 0 ? { details: [...details] } : {}),
    },
  };
}

/** Errors from Express itself and body-parser (malformed JSON, body too large) carry a status. */
function httpErrorStatus(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  if (typeof statusCode === 'number') return statusCode;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Converts anything thrown into a safe response. Only `AppError` messages reach the client.
 * Everything else gets the code's standard message, so internals (SQL, stack traces, provider
 * responses, file paths) never leak.
 */
export function toErrorResponse(
  error: unknown,
  correlationId: string,
  requestId?: string,
): ErrorResponse {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: body(error.code, error.message, correlationId, requestId, error.details),
      headers: error.headers ?? {},
    };
  }

  if (isProviderError(error)) {
    const code: ErrorCode =
      error.kind === 'not_configured' ? 'SERVICE_UNAVAILABLE' : 'UPSTREAM_ERROR';
    return {
      statusCode: code === 'UPSTREAM_ERROR' ? 502 : 503,
      body: body(code, DEFAULT_MESSAGES[code], correlationId, requestId),
      headers: {},
    };
  }

  const status = httpErrorStatus(error);
  if (status !== undefined) {
    if (status >= 400 && status < 500) {
      const code = CODE_BY_STATUS[status] ?? 'BAD_REQUEST';
      return {
        statusCode: status,
        body: body(code, DEFAULT_MESSAGES[code], correlationId, requestId),
        headers: {},
      };
    }
    if (status === 503) {
      return {
        statusCode: 503,
        body: body(
          'SERVICE_UNAVAILABLE',
          DEFAULT_MESSAGES.SERVICE_UNAVAILABLE,
          correlationId,
          requestId,
        ),
        headers: {},
      };
    }
  }

  return {
    statusCode: 500,
    body: body('INTERNAL_ERROR', DEFAULT_MESSAGES.INTERNAL_ERROR, correlationId, requestId),
    headers: {},
  };
}

/**
 * Every authorization failure (403 FORBIDDEN) is written to the audit trail as
 * `auth.access.denied`: who (actor, session and roles come from the request context), which
 * API (method + route template, so no ids or query strings), when, and the internal reason.
 * Never awaited and never allowed to change the response: a failing audit sink is logged.
 */
function recordDenial(error: unknown, request: Request): void {
  const route = (request.route as { path?: unknown } | undefined)?.path;
  const api = typeof route === 'string' ? `${request.baseUrl}${route}` : request.path;
  const reason = error instanceof AppError ? (error.reason ?? 'forbidden') : 'forbidden';
  const principal = request.principal;
  request.log.warn(
    { operation: 'authz.denied', userId: principal?.userId ?? null, api, reason },
    'access denied',
  );
  request.deps.audit
    .record({
      action: 'auth.access.denied',
      outcome: 'denied',
      resource: { type: 'api', id: `${request.method} ${api}` },
      metadata: { reason, roles: principal?.roles ?? [], method: request.method, api },
    })
    .catch((auditError: unknown) => {
      request.log.error({ err: auditError }, 'failed to record access denial');
    });
}

/** Final error middleware: every failure leaves through here as the standard envelope. */
export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, next) => {
  if (response.headersSent) {
    // Too late to send an envelope; let Express abort the connection.
    next(error);
    return;
  }
  const result = toErrorResponse(error, request.correlationId, request.id);
  if (result.body.error.code === 'FORBIDDEN') recordDenial(error, request);
  // The structured line for this error is written by errorLoggerMiddleware, just before.
  response.status(result.statusCode).set(result.headers).json(result.body);
};

/** Runs after every router: nothing matched. */
export const notFoundHandler: RequestHandler = (request, response) => {
  const result = toErrorResponse(new AppError('NOT_FOUND'), request.correlationId, request.id);
  response.status(404).json(result.body);
};
