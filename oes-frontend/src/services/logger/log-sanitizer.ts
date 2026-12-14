/**
 * Removes secrets and unnecessary personal data from anything about to be logged. Pure and
 * synchronous, with no dependencies, so it can be unit tested alone. Mirrors the backend's
 * LogSanitizer (same key list). Sensitive values are removed by key name AND by what the text
 * looks like (tokens, card numbers, e-mail addresses, images), because callers cannot be relied
 * on to know which of their values is sensitive.
 */
export const REDACTED = '[REDACTED]';
export const REDACTED_IMAGE = '[REDACTED_IMAGE]';

const MAX_DEPTH = 8;
const MAX_ITEMS = 50;
const MAX_STRING = 1_000;

/** Keys compared after lower-casing and dropping `_`, `-` and spaces. */
const EXACT_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'confirmpassword',
  'currentpassword',
  'newpassword',
  'otp',
  'otpcode',
  'onetimepassword',
  'authorization',
  'cookie',
  'setcookie',
  'apikey',
  'clientsecret',
  'cardnumber',
  'cardno',
  'cvv',
  'cvc',
  'pan',
  'expiry',
  'expirydate',
  'bankaccountnumber',
  'accountnumber',
  'ifsc',
  'upi',
  'upiid',
  'vpa',
  'signature',
  'sessionid',
  'privatekey',
]);

/** A key containing one of these is sensitive (`accessToken`, `razorpay_signature`, ...). */
const KEY_FRAGMENTS = [
  'password',
  'token',
  'secret',
  'credential',
  'snapshot',
  'screenshot',
  'webcam',
  'dataurl',
  'base64',
  'photo',
  'avatar',
  'apikey',
  'cardnumber',
  'signature',
];

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[\s_-]+/g, '');
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (EXACT_KEYS.has(normalized)) return true;
  if (normalized.startsWith('otp') && normalized !== 'otprequired') return true;
  return KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

const JWT = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
const BEARER = /\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi;
const IMAGE_DATA_URL = /data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+/gi;
const SENSITIVE_QUERY =
  /((?:^|[\s?&;,])(?:token|access_token|refresh_token|id_token|code|signature|key|api_key|otp|password|secret|sig)=)[^&#\s]+/gi;
const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const LONG_DIGITS = /\b(?:\d[ -]?){13,19}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let value = Number(digits[index]);
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Cleans one string value. */
export function sanitizeString(value: string): string {
  let text = value;
  text = text.replace(IMAGE_DATA_URL, REDACTED_IMAGE);
  text = text.replace(JWT, '[REDACTED_TOKEN]');
  text = text.replace(BEARER, (_match, scheme: string) => `${scheme} ${REDACTED}`);
  text = text.replace(SENSITIVE_QUERY, `$1${REDACTED}`);
  text = text.replace(LONG_DIGITS, (match) => {
    const digits = match.replace(/[ -]/g, '');
    return digits.length >= 13 && luhn(digits) ? '[REDACTED_CARD]' : match;
  });
  text = text.replace(EMAIL, (_match, first: string, domain: string) => `${first}***@${domain}`);
  return text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}…[truncated]` : text;
}

function sanitizeError(error: Error, depth: number, seen: WeakSet<object>): unknown {
  const out: Record<string, unknown> = {
    name: error.name,
    message: sanitizeString(error.message),
  };
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') out.code = sanitizeString(code);
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number') out.status = status;
  // The stack is never kept: it can hold file paths and values, and the browser is not the place
  // to keep it. `cause` is followed (one level of the chain at a time) with the same rules.
  if (error.cause !== undefined && depth < MAX_DEPTH) {
    out.cause = walk(error.cause, depth + 1, seen);
  }
  return out;
}

function walk(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  switch (typeof value) {
    case 'string':
      return sanitizeString(value);
    case 'number':
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'function':
    case 'symbol':
      return undefined;
    default:
      break;
  }
  const object = value;
  if (seen.has(object)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[Truncated]';
  seen.add(object);
  try {
    if (object instanceof Error) return sanitizeError(object, depth, seen);
    if (object instanceof Date) return Number.isNaN(object.getTime()) ? null : object.toISOString();
    if (typeof Blob !== 'undefined' && object instanceof Blob) return '[Blob]';
    if (typeof FormData !== 'undefined' && object instanceof FormData) return '[FormData]';
    if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) return '[Binary]';
    if (Array.isArray(object)) {
      const items = (object as unknown[])
        .slice(0, MAX_ITEMS)
        .map((item) => walk(item, depth + 1, seen));
      if (object.length > MAX_ITEMS) items.push(`[${String(object.length - MAX_ITEMS)} more]`);
      return items;
    }
    const out: Record<string, unknown> = {};
    const entries = Object.entries(object as Record<string, unknown>);
    for (const [key, inner] of entries.slice(0, MAX_ITEMS)) {
      out[key] = isSensitiveKey(key) ? REDACTED : walk(inner, depth + 1, seen);
    }
    if (entries.length > MAX_ITEMS) out['…'] = `${String(entries.length - MAX_ITEMS)} more keys`;
    return out;
  } finally {
    seen.delete(object);
  }
}

/** Sanitizes any value: nested objects, arrays, errors, cycles and long strings are handled. */
export function sanitizeForLog(value: unknown): unknown {
  try {
    return walk(value, 0, new WeakSet<object>());
  } catch {
    // Logging must never throw.
    return '[Unserializable]';
  }
}
