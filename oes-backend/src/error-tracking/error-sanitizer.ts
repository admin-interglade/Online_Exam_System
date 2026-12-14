import { REDACTED, sanitizeLogValue, sanitizeString } from '../observability/log-sanitizer.js';

/**
 * The sanitizer for everything that leaves the process towards the error tracker
 * (docs/error-tracking-api.md decision 5). It is the OES-115 `LogSanitizer` plus the keys that
 * must never appear in an error report even though they are fine in a business log: student
 * answers, question content and personal details. Pure, never throws.
 */

/** Normalized (lower case, letters and digits only) keys whose value is replaced. */
const TRACKING_ONLY_KEYS: ReadonlySet<string> = new Set([
  // Exam content: never in an error payload.
  'answer',
  'answers',
  'answertext',
  'selectedanswer',
  'selectedanswers',
  'selectedoption',
  'selectedoptions',
  'selectedoptionid',
  'correctanswer',
  'correctanswers',
  'correctoption',
  'correctoptionid',
  'option',
  'options',
  'optiontext',
  'question',
  'questions',
  'questiontext',
  'questioncontent',
  'questionbody',
  'explanation',
  'stem',
  // Proctoring media.
  'frame',
  'frames',
  'screenshot',
  'webcam',
  // Request and response bodies are never attached.
  'body',
  'rawbody',
  'requestbody',
  'responsebody',
  'data',
  // Personal data nobody needs to debug an error.
  'email',
  'contactemail',
  'phone',
  'mobile',
  'contactmobile',
  'contactnumber',
  'address',
  'addressline',
  'dateofbirth',
  'dob',
  'username',
  'fullname',
  'firstname',
  'lastname',
  'studentname',
  'parentguardianname',
  'ip',
  'ipaddress',
  'useragent',
]);

const MAX_DEPTH = 8;
const DATA_IMAGE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{16,}/gi;
const LONG_BASE64 = /\b[A-Za-z0-9+/]{200,}={0,2}/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const LONG_NUMBER = /\b\d{5,}\b/g;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isTrackingSensitiveKey(key: string): boolean {
  return TRACKING_ONLY_KEYS.has(normalizeKey(key));
}

/** Free text from exceptions and logs: secrets, images and long encoded blobs removed. */
export function scrubText(text: string): string {
  return sanitizeString(text.replace(DATA_IMAGE, '[REDACTED_IMAGE]').replace(LONG_BASE64, '[BLOB]'));
}

/**
 * The text used for grouping and display: like `scrubText`, with ids replaced, so "attempt 4821
 * not found" and "attempt 9170 not found" are one issue, not two.
 */
export function normalizeMessage(text: string): string {
  return scrubText(text).replace(UUID, '<id>').replace(LONG_NUMBER, '<n>');
}

function walk(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[Truncated]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, seen, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: scrubText(value.message) };
  }
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    result[key] = isTrackingSensitiveKey(key) ? REDACTED : walk(item, seen, depth + 1);
  }
  return result;
}

/** Returns `value` safe to attach to an error report. Never throws. */
export function sanitizeForTracking<T>(value: T): T {
  try {
    return sanitizeLogValue(walk(value, new WeakSet<object>(), 0)) as T;
  } catch {
    return REDACTED as T;
  }
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // a JWT
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /data:image\/[a-z0-9.+-]+;base64,/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/**
 * The last check before an event leaves: true when a secret pattern is still in the serialized
 * event after sanitizing. Such an event is dropped rather than sent.
 */
export function containsSecret(payload: unknown): boolean {
  try {
    const text = JSON.stringify(payload);
    return SECRET_PATTERNS.some((pattern) => pattern.test(text));
  } catch {
    return true;
  }
}
