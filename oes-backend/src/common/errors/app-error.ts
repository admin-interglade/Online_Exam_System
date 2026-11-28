/**
 * Stable, machine-readable error codes. Clients branch on `code`, never on `message`.
 * Add codes here rather than inventing ad-hoc strings in modules.
 */
export const ERROR_CODES = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  HTTPS_REQUIRED: 'HTTPS_REQUIRED',
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const STATUS_BY_CODE: Readonly<Record<ErrorCode, number>> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  HTTPS_REQUIRED: 403,
  ORIGIN_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  UPSTREAM_ERROR: 502,
  SERVICE_UNAVAILABLE: 503,
};

/** Default client-safe messages. They never contain internal detail. */
export const DEFAULT_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  BAD_REQUEST: 'The request could not be processed.',
  VALIDATION_FAILED: 'The request contains invalid data.',
  UNAUTHENTICATED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  HTTPS_REQUIRED: 'HTTPS is required.',
  ORIGIN_NOT_ALLOWED: 'The request origin is not allowed.',
  NOT_FOUND: 'The requested resource was not found.',
  METHOD_NOT_ALLOWED: 'The method is not allowed for this resource.',
  CONFLICT: 'The request conflicts with the current state of the resource.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  UNSUPPORTED_MEDIA_TYPE: 'The request content type is not supported.',
  RATE_LIMITED: 'Too many requests. Please retry later.',
  INTERNAL_ERROR: 'An unexpected error occurred.',
  UPSTREAM_ERROR: 'A dependent service failed to respond correctly.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable.',
};

/** A field-level problem. `field` is a path such as `body.email` or `query.page`. */
export interface ErrorDetail {
  readonly field?: string;
  readonly issue: string;
}

export interface AppErrorOptions {
  /** Client-safe message. Defaults to the code's standard message. */
  readonly message?: string;
  readonly details?: readonly ErrorDetail[];
  /** Internal cause. Logged, never sent to the client. */
  readonly cause?: unknown;
  /** Extra response headers, e.g. `Retry-After`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * The only error type business code should throw for expected failures. Its message and
 * details are sent to the client, so they must never contain secrets, SQL, stack traces or
 * other users' data. Anything else thrown becomes a generic 500.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: readonly ErrorDetail[] | undefined;
  readonly headers: Readonly<Record<string, string>> | undefined;

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? DEFAULT_MESSAGES[code], { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.statusCode = STATUS_BY_CODE[code];
    this.details = options.details;
    this.headers = options.headers;
  }

  static badRequest(message?: string, details?: readonly ErrorDetail[]): AppError {
    return new AppError('BAD_REQUEST', { message, details });
  }

  static validation(details: readonly ErrorDetail[], message?: string): AppError {
    return new AppError('VALIDATION_FAILED', { message, details });
  }

  static unauthenticated(): AppError {
    return new AppError('UNAUTHENTICATED');
  }

  static forbidden(message?: string): AppError {
    return new AppError('FORBIDDEN', { message });
  }

  /** Use for missing resources AND for resources outside the caller's tenant (no existence leak). */
  static notFound(resource = 'resource'): AppError {
    return new AppError('NOT_FOUND', { message: `The requested ${resource} was not found.` });
  }

  static conflict(message?: string): AppError {
    return new AppError('CONFLICT', { message });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
