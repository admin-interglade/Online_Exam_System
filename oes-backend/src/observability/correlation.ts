import { randomBytes } from 'node:crypto';

/**
 * Correlation and request identifiers (docs/structured-logging-api.md).
 *
 * - `correlationId` identifies a business operation. The browser keeps one across related calls,
 *   queue messages and workers reuse it.
 * - `requestId` is new for every HTTP request.
 *
 * Both are `<prefix>_<26 lowercase base32 characters>`: a 10 character millisecond timestamp
 * (so ids sort by creation time in the log platform) followed by 16 random characters.
 */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** A caller-supplied id is accepted only if it is short and log-safe (a UUID also passes). */
export const SAFE_ID = /^[A-Za-z0-9._:-]{8,64}$/;

function ulid(): string {
  let time = Date.now();
  let head = '';
  for (let index = 0; index < 10; index += 1) {
    head = ALPHABET.charAt(time % 32) + head;
    time = Math.floor(time / 32);
  }
  const random = randomBytes(16);
  let tail = '';
  for (const byte of random) tail += ALPHABET.charAt(byte % 32);
  return head + tail;
}

export function newCorrelationId(): string {
  return `cor_${ulid()}`;
}

export function newRequestId(): string {
  return `req_${ulid()}`;
}

export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value);
}

/** The caller's id when it is valid, otherwise a new one. */
export function resolveCorrelationId(header: unknown): string {
  const value = Array.isArray(header) ? (header as unknown[])[0] : header;
  return isValidCorrelationId(value) ? value : newCorrelationId();
}

/** The caller's `X-Request-Id` when it is log-safe, otherwise a new `req_` id. */
export function resolveRequestId(header: unknown): string {
  const value = Array.isArray(header) ? (header as unknown[])[0] : header;
  return isValidCorrelationId(value) ? value : newRequestId();
}

/** One correlation id for log lines written outside any operation (startup, shutdown). */
export const PROCESS_CORRELATION_ID = newCorrelationId();
