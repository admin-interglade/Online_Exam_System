/**
 * The central log sanitizer (docs/structured-logging-api.md). Applied by the logger itself to
 * every line, so call sites cannot forget it. The frontend ships the same key list in
 * `src/services/logger/log-sanitizer.ts`.
 *
 * - Keys that name a secret are masked, whatever the value (`password`, `access_token`,
 *   `Authorization`, `x-api-key`, `cardNumber` ...); the comparison ignores case, `_`, `-`.
 * - String values are scanned for secrets that travel under harmless keys (JWTs, `Bearer ...`,
 *   card numbers that pass the Luhn check, e-mail addresses, `?token=` style query parameters).
 * - Error objects keep their prototype, so `type` stays correct, but the message, stack and
 *   `cause` are sanitized.
 * - Nested objects, arrays and cycles are handled; depth is limited.
 * - Copy on write: a value with nothing to mask is returned as the same reference.
 */
export const REDACTED = '[REDACTED]';
const MAX_DEPTH = 8;

const SENSITIVE_KEYS = [
  'password',
  'passwd',
  'confirmpassword',
  'newpassword',
  'currentpassword',
  'oldpassword',
  'passcode',
  'otp',
  'otpcode',
  'pin',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'sessiontoken',
  'csrftoken',
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
  'apikey',
  'xapikey',
  'clientsecret',
  'secret',
  'webhooksecret',
  'signingsecret',
  'privatekey',
  'signature',
  'xsignature',
  'xrazorpaysignature',
  'cardnumber',
  'cardno',
  'cvv',
  'cvc',
  'pan',
  'expiry',
  'bankaccountnumber',
  'accountnumber',
  'ifsc',
  'upi',
  'upiid',
  'vpa',
  'sessionid',
  'snapshot',
  'image',
  'imagedata',
  'photo',
  'webcamimage',
] as const;

const SENSITIVE_SET: ReadonlySet<string> = new Set(SENSITIVE_KEYS);
/** A key is sensitive when it equals, or ends with, one of these (apiKey, userPassword ...). */
const SENSITIVE_SUFFIX = /(password|passcode|secret|token|apikey|authorization|cardnumber|cvv)$/;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return SENSITIVE_SET.has(normalized) || SENSITIVE_SUFFIX.test(normalized);
}

const JWT = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]*/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const QUERY_SECRET =
  /([?&;](?:token|access_token|refresh_token|code|signature|sig|key|api_key|apikey|secret|password|otp)=)[^&\s#"']+/gi;
const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const CARD_CANDIDATE = /\b(?:\d[ -]?){12,18}\d\b/g;

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Masks secrets inside free text (messages, stack traces, URLs, exception messages). */
export function sanitizeString(value: string): string {
  if (value.length < 6) return value;
  let result = value;
  if (result.includes('eyJ')) result = result.replace(JWT, REDACTED);
  if (/bearer|basic/i.test(result)) result = result.replace(BEARER, `$1 ${REDACTED}`);
  if (result.includes('=')) result = result.replace(QUERY_SECRET, `$1${REDACTED}`);
  if (result.includes('@')) result = result.replace(EMAIL, '$1***@$2');
  if (
    /\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d[ -]?\d/.test(result)
  ) {
    result = result.replace(CARD_CANDIDATE, (match) => {
      const digits = match.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhnValid(digits) ? REDACTED : match;
    });
  }
  return result;
}

function sanitizeError(error: Error, seen: WeakSet<object>, depth: number): Error {
  const record = error as Error & Record<string, unknown>;
  const message = sanitizeString(error.message);
  const stack = typeof error.stack === 'string' ? sanitizeString(error.stack) : undefined;
  let changed = message !== error.message || stack !== error.stack;
  const extra: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (key === 'message' || key === 'stack') continue;
    const original = record[key];
    const clean = isSensitiveKey(key) ? REDACTED : walk(original, seen, depth + 1);
    extra[key] = clean;
    if (clean !== original) changed = true;
  }
  const cause = (error as { cause?: unknown }).cause;
  const cleanCause = cause === undefined ? undefined : walk(cause, seen, depth + 1);
  if (cleanCause !== cause) changed = true;
  if (!changed) return error;
  const copy = Object.create(Object.getPrototypeOf(error) as object | null) as Error;
  Object.defineProperty(copy, 'message', { value: message, enumerable: false, writable: true });
  if (stack !== undefined) {
    Object.defineProperty(copy, 'stack', { value: stack, enumerable: false, writable: true });
  }
  if (cleanCause !== undefined) {
    Object.defineProperty(copy, 'cause', { value: cleanCause, enumerable: false, writable: true });
  }
  for (const [key, value] of Object.entries(extra)) {
    Object.defineProperty(copy, key, { value, enumerable: true, writable: true });
  }
  return copy;
}

function walk(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === 'string') return sanitizeString(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH) return REDACTED;
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  try {
    if (value instanceof Error) return sanitizeError(value, seen, depth);
    if (Array.isArray(value)) {
      let copy: unknown[] | undefined;
      const items = value as unknown[];
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        const clean = walk(item, seen, depth + 1);
        if (clean !== item) {
          copy ??= items.slice();
          copy[index] = clean;
        }
      }
      return copy ?? value;
    }
    // Class instances (sockets, responses, pg clients) are left to the serializers.
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return value;
    let copy: Record<string, unknown> | undefined;
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const original = record[key];
      const clean = isSensitiveKey(key) ? REDACTED : walk(original, seen, depth + 1);
      if (clean !== original) {
        copy ??= { ...record };
        copy[key] = clean;
      }
    }
    return copy ?? value;
  } finally {
    // A shared (non-circular) reference may legitimately appear twice; only ancestors count.
    seen.delete(value);
  }
}

/** Returns `value` with every sensitive key masked and every string scanned. Never throws. */
export function sanitizeLogValue<T>(value: T): T {
  try {
    return walk(value, new WeakSet<object>(), 0) as T;
  } catch {
    return REDACTED as T;
  }
}

/** The sanitizer as an object, for callers that prefer injecting it. */
export const LogSanitizer = {
  sanitize: sanitizeLogValue,
  sanitizeString,
  isSensitiveKey,
  REDACTED,
} as const;
