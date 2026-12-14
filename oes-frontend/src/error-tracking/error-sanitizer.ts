import { REDACTED, sanitizeForLog, sanitizeString } from '@/services/logger/log-sanitizer';
import { routeTemplate } from '@/services/logger/operations';

/**
 * Everything bound for the error tracker passes through here first (backend
 * docs/error-tracking-api.md decision 5). It builds on the OES-115 log sanitizer (secrets, tokens,
 * card numbers, e-mail addresses, images) and adds the exam-specific fields that must never leave
 * the browser: question text, options, correct answers and the student's answers.
 */
const EXAM_CONTENT_KEYS = new Set([
  'answer',
  'answers',
  'answertext',
  'selectedanswer',
  'selectedoption',
  'selectedoptionid',
  'selectedoptions',
  'correctanswer',
  'correctoption',
  'correctoptionid',
  'explanation',
  'question',
  'questions',
  'questiontext',
  'questionbody',
  'options',
  'optiontext',
  'choices',
  'prompt',
  'body',
  'requestbody',
  'responsebody',
  'data',
  'payload',
  'formdata',
  'state',
  'pagestate',
]);

/** Keys holding personal data we avoid sending at all. */
const PERSONAL_KEYS = new Set([
  'email',
  'phone',
  'mobile',
  'mobilenumber',
  'address',
  'dateofbirth',
  'dob',
  'username',
  'fullname',
  'firstname',
  'lastname',
  'name',
  'ip',
  'ipaddress',
]);

const MAX_DEPTH = 6;
const MAX_KEYS = 40;
const MAX_STRING = 500;

function normalize(key: string): string {
  return key.toLowerCase().replace(/[\s_-]+/g, '');
}

export function isExamContentKey(key: string): boolean {
  const normalized = normalize(key);
  return EXAM_CONTENT_KEYS.has(normalized) || PERSONAL_KEYS.has(normalized);
}

/** Text with secrets masked, digits-in-ids kept short, and a length cap. */
export function cleanText(value: string, max = MAX_STRING): string {
  return sanitizeString(value).slice(0, max);
}

/** A URL reduced to its route template: no origin, query string, fragment or ids. */
export function safeRoute(url: string): string {
  let path = url;
  try {
    path = new URL(url, 'http://local.invalid').pathname;
  } catch {
    path = url.split('?')[0] ?? url;
  }
  try {
    return routeTemplate(path).slice(0, 200);
  } catch {
    return path.slice(0, 200);
  }
}

/**
 * Deep copy of `value` that is safe to send: secrets (by key and by shape), exam content and
 * personal fields are replaced by `[REDACTED]`, depth, key counts and string lengths are capped,
 * cycles and errors are handled by the log sanitizer.
 */
export function sanitizeForTracking(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (value instanceof Error) return sanitizeForLog(value);
  if (Array.isArray(value)) {
    return (value as unknown[])
      .slice(0, MAX_KEYS)
      .map((item) => sanitizeForTracking(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_KEYS) break;
      count += 1;
      out[key] = isExamContentKey(key) ? REDACTED : sanitizeForTracking(item, depth + 1);
    }
    // Secrets by key name and by shape: the shared sanitizer is the second, final pass.
    return sanitizeForLog(out);
  }
  return REDACTED;
}

/** A short tag value: text only, no ids in long form, capped. */
export function tagValue(value: unknown, max = 200): string | undefined {
  if (value === null || value === undefined) return undefined;
  let text: string;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    text = String(value);
  else return undefined;
  return text === '' ? undefined : cleanText(text, max);
}

/** Whether a string still looks like a secret after cleaning (last line of defence). */
const SECRET_SHAPE = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*|\bBearer\s+[\w.~+/=-]{6,}|data:image\//i;
export function stillLooksSecret(text: string): boolean {
  return SECRET_SHAPE.test(text);
}
