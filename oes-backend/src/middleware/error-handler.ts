import type { FastifyError, FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';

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
  details?: readonly ErrorDetail[],
) {
  return {
    error: {
      code,
      message,
      correlationId,
      ...(details && details.length > 0 ? { details: [...details] } : {}),
    },
  };
}

function isFastifyError(error: unknown): error is FastifyError {
  return error instanceof Error && typeof (error as Partial<FastifyError>).statusCode === 'number';
}

/**
 * Converts anything thrown into a safe response. Only `AppError` messages reach the client.
 * Everything else gets the code's standard message, so internals (SQL, stack traces, provider
 * responses, file paths) never leak.
 */
export function toErrorResponse(error: unknown, correlationId: string): ErrorResponse {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: body(error.code, error.message, correlationId, error.details),
      headers: error.headers ?? {},
    };
  }

  if (hasZodFastifySchemaValidationErrors(error)) {
    const context = (error as { validationContext?: string }).validationContext;
    const details = error.validation.map((issue): ErrorDetail => {
      const path = issue.instancePath.replace(/^\//, '').replaceAll('/', '.');
      const field = [context, path].filter((part) => part !== undefined && part !== '').join('.');
      return field === ''
        ? { issue: issue.message ?? 'Invalid value' }
        : { field, issue: issue.message ?? 'Invalid value' };
    });
    return {
      statusCode: 400,
      body: body('VALIDATION_FAILED', DEFAULT_MESSAGES.VALIDATION_FAILED, correlationId, details),
      headers: {},
    };
  }

  if (isProviderError(error)) {
    const code: ErrorCode =
      error.kind === 'not_configured' ? 'SERVICE_UNAVAILABLE' : 'UPSTREAM_ERROR';
    return {
      statusCode: code === 'UPSTREAM_ERROR' ? 502 : 503,
      body: body(code, DEFAULT_MESSAGES[code], correlationId),
      headers: {},
    };
  }

  if (!isResponseSerializationError(error) && isFastifyError(error)) {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      const code = CODE_BY_STATUS[status] ?? 'BAD_REQUEST';
      return {
        statusCode: status,
        body: body(code, DEFAULT_MESSAGES[code], correlationId),
        headers: {},
      };
    }
    if (status === 503) {
      return {
        statusCode: 503,
        body: body('SERVICE_UNAVAILABLE', DEFAULT_MESSAGES.SERVICE_UNAVAILABLE, correlationId),
        headers: {},
      };
    }
  }

  return {
    statusCode: 500,
    body: body('INTERNAL_ERROR', DEFAULT_MESSAGES.INTERNAL_ERROR, correlationId),
    headers: {},
  };
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const response = toErrorResponse(error, request.id);
    if (response.statusCode >= 500) {
      // Full diagnostics (stack, cause chain) go to protected logs only.
      request.log.error({ err: error }, 'request failed');
    } else {
      request.log.info(
        { code: response.body.error.code, statusCode: response.statusCode },
        'request rejected',
      );
    }
    return reply.code(response.statusCode).headers(response.headers).send(response.body);
  });

  app.setNotFoundHandler((request, reply) => {
    const response = toErrorResponse(new AppError('NOT_FOUND'), request.id);
    return reply.code(404).send(response.body);
  });
}
