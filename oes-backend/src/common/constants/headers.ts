/** Header names used across the API. HTTP header names are case-insensitive; use lower case. */
export const HEADERS = {
  /** This request's own id: accepted from clients/proxies when log-safe, echoed on every response. */
  REQUEST_ID: 'x-request-id',
  /** The business operation's id, kept by the browser across related calls (structured logging). */
  CORRELATION_ID: 'x-correlation-id',
  /** Client-generated key that makes a POST safe to retry (see docs/api-conventions.md). */
  IDEMPOTENCY_KEY: 'idempotency-key',
  RETRY_AFTER: 'retry-after',
} as const;
