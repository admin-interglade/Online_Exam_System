import { isAxiosError } from 'axios';

import { HTTP_STATUS } from '@/constants/http';

export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'unauthorized'
  | 'forbidden'
  | 'notFound'
  | 'validation'
  | 'conflict'
  | 'rateLimited'
  | 'server'
  | 'unknown';

/**
 * User-facing copy per error kind. Backend messages are never shown verbatim, so internal
 * details (SQL, stack traces, hostnames) cannot leak into the UI.
 */
export const API_ERROR_MESSAGES: Record<ApiErrorKind, string> = {
  network: 'Unable to reach the server. Check your connection and try again.',
  timeout: 'The request took too long. Please try again.',
  cancelled: 'The request was cancelled.',
  unauthorized: 'Please sign in to continue.',
  forbidden: 'You do not have permission to perform this action.',
  notFound: 'The requested item could not be found.',
  validation: 'Some information is invalid. Please review the highlighted fields.',
  conflict: 'This item was changed by someone else. Refresh and try again.',
  rateLimited: 'Too many requests. Please wait a moment and try again.',
  server: 'Something went wrong on our side. Please try again later.',
  unknown: 'Something went wrong. Please try again.',
};

/** Normalized error thrown by every API call. Components only ever see this type. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  /** Safe, user-facing message. */
  readonly userMessage: string;
  /** Request method + URL, for development logs only. */
  readonly requestLabel: string | undefined;

  constructor(
    kind: ApiErrorKind,
    options: { status?: number; requestLabel?: string; cause?: unknown } = {},
  ) {
    super(API_ERROR_MESSAGES[kind], { cause: options.cause });
    this.name = 'ApiError';
    this.kind = kind;
    this.status = options.status;
    this.userMessage = API_ERROR_MESSAGES[kind];
    this.requestLabel = options.requestLabel;
  }

  /** Errors the user can't fix by retrying the same request. */
  get isClientError(): boolean {
    return this.status !== undefined && this.status >= 400 && this.status < 500;
  }
}

function kindFromStatus(status: number): ApiErrorKind {
  switch (status) {
    case HTTP_STATUS.BAD_REQUEST:
    case HTTP_STATUS.UNPROCESSABLE_ENTITY:
      return 'validation';
    case HTTP_STATUS.UNAUTHORIZED:
      return 'unauthorized';
    case HTTP_STATUS.FORBIDDEN:
      return 'forbidden';
    case HTTP_STATUS.NOT_FOUND:
      return 'notFound';
    case HTTP_STATUS.CONFLICT:
      return 'conflict';
    case HTTP_STATUS.TOO_MANY_REQUESTS:
      return 'rateLimited';
    default:
      return status >= HTTP_STATUS.INTERNAL_SERVER_ERROR ? 'server' : 'unknown';
  }
}

/**
 * Converts anything thrown during a request into an ApiError.
 *
 * The backend error-body format is PENDING BACKEND CONFIRMATION, so field-level validation
 * details are not parsed yet; only the HTTP status is used.
 */
export function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (!isAxiosError(error)) return new ApiError('unknown', { cause: error });

  const requestLabel = error.config
    ? `${(error.config.method ?? 'get').toUpperCase()} ${error.config.url ?? ''}`
    : undefined;
  const base = { requestLabel, cause: error };

  if (error.code === 'ERR_CANCELED') return new ApiError('cancelled', base);
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return new ApiError('timeout', base);
  }
  if (!error.response) return new ApiError('network', base);

  const { status } = error.response;
  return new ApiError(kindFromStatus(status), { ...base, status });
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
