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

/**
 * A field-level problem reported by the backend. `field` is the request field name with the
 * backend's location prefix removed (`body.email` → `email`). `issue` is backend text: map it
 * to your own copy rather than showing it verbatim.
 */
export interface ApiFieldError {
  readonly field: string;
  readonly issue: string;
}

/** Normalized error thrown by every API call. Components only ever see this type. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  /** Backend error code (e.g. `CONFLICT`, `VALIDATION_FAILED`) when the body carried one. */
  readonly code: string | undefined;
  /** Field-level details from the backend error body; empty when there were none. */
  readonly fieldErrors: readonly ApiFieldError[];
  /**
   * The backend `error` object as sent, for the few errors that carry extra data (for example the
   * server's current answer on a stale write). Never shown to the user.
   */
  readonly errorBody: Readonly<Record<string, unknown>> | undefined;
  /** Seconds from the `Retry-After` response header (429, 423, 503), when present. */
  readonly retryAfterSeconds: number | undefined;
  /** Safe, user-facing message. */
  readonly userMessage: string;
  /** Request method + URL, for development logs only. */
  readonly requestLabel: string | undefined;
  /**
   * The correlation id of the business operation (response header or error body), shown to the
   * user as a support reference and attached to logs. Never a secret.
   */
  readonly correlationId: string | undefined;
  /** The id of this one HTTP request (`X-Request-Id`), when the server sent it. */
  readonly requestId: string | undefined;

  constructor(
    kind: ApiErrorKind,
    options: {
      status?: number;
      requestLabel?: string;
      cause?: unknown;
      code?: string;
      fieldErrors?: readonly ApiFieldError[];
      retryAfterSeconds?: number;
      errorBody?: Readonly<Record<string, unknown>>;
      correlationId?: string;
      requestId?: string;
    } = {},
  ) {
    super(API_ERROR_MESSAGES[kind], { cause: options.cause });
    this.name = 'ApiError';
    this.kind = kind;
    this.status = options.status;
    this.correlationId = options.correlationId;
    this.requestId = options.requestId;
    // The reference lets support find the operation in the logs. Only errors the user cannot fix
    // themselves carry it, so validation and similar messages stay short.
    this.userMessage =
      options.correlationId && (kind === 'server' || kind === 'unknown')
        ? `${API_ERROR_MESSAGES[kind]} (Reference: ${options.correlationId})`
        : API_ERROR_MESSAGES[kind];
    this.requestLabel = options.requestLabel;
    this.code = options.code;
    this.fieldErrors = options.fieldErrors ?? [];
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.errorBody = options.errorBody;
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

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const FIELD_LOCATION_PREFIX = /^(body|query|params|headers)\./;

/**
 * Reads the backend error envelope (oes-backend docs/api-conventions.md):
 * `{ "error": { "code", "message", "correlationId", "details"?: [{ "field"?, "issue" }] } }`.
 * Anything else yields no code and no field errors. `message` is deliberately ignored.
 */
const SAFE_ID = /^[A-Za-z0-9._:-]{8,64}$/;

function safeId(value: unknown): string | undefined {
  return typeof value === 'string' && SAFE_ID.test(value) ? value : undefined;
}

function readErrorBody(data: unknown): {
  code?: string;
  fieldErrors: ApiFieldError[];
  errorBody?: UnknownRecord;
  correlationId?: string;
  requestId?: string;
} {
  const error = isRecord(data) ? data.error : undefined;
  if (!isRecord(error)) return { fieldErrors: [] };
  const code = typeof error.code === 'string' ? error.code : undefined;
  const details = Array.isArray(error.details) ? error.details : [];
  const fieldErrors = details.flatMap((detail): ApiFieldError[] => {
    if (!isRecord(detail) || typeof detail.field !== 'string') return [];
    const issue = typeof detail.issue === 'string' ? detail.issue : '';
    return [{ field: detail.field.replace(FIELD_LOCATION_PREFIX, ''), issue }];
  });
  return {
    code,
    fieldErrors,
    errorBody: error,
    correlationId: safeId(error.correlationId),
    requestId: safeId(error.requestId),
  };
}

/** Converts anything thrown during a request into an ApiError. */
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
  const body: unknown = error.response.data;
  const retryAfter = Number(error.response.headers['retry-after']);
  const parsed = readErrorBody(body);
  const correlationId = safeId(error.response.headers['x-correlation-id']) ?? parsed.correlationId;
  const requestId = safeId(error.response.headers['x-request-id']) ?? parsed.requestId;
  return new ApiError(kindFromStatus(status), {
    ...base,
    status,
    code: parsed.code,
    fieldErrors: parsed.fieldErrors,
    errorBody: parsed.errorBody,
    ...(correlationId ? { correlationId } : {}),
    ...(requestId ? { requestId } : {}),
    ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
  });
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
