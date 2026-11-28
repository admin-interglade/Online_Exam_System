/** Header names used across the API. HTTP header names are case-insensitive; use lower case. */
export const HEADERS = {
  /** Correlation ID accepted from clients/proxies and echoed on every response. */
  REQUEST_ID: 'x-request-id',
  /** Client-generated key that makes a POST safe to retry (see docs/api-conventions.md). */
  IDEMPOTENCY_KEY: 'idempotency-key',
  RETRY_AFTER: 'retry-after',
} as const;
