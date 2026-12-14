/**
 * Sensitive-data handling for logs and audit metadata. Personal data (names, emails, phone
 * numbers) and secrets are never logged in clear. Log identifiers (user ID, resource ID)
 * instead.
 */

/**
 * Pino-style redaction paths. The logger no longer applies them (the central sanitizer in
 * `observability/log-sanitizer.ts` masks the same keys at any depth, much faster); they remain as
 * the documented minimum the sanitizer's key list must cover.
 */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.apiKey',
  '*.otp',
  '*.cardNumber',
  '*.cvv',
  'err.config.headers',
] as const;

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|otp|pin|cvv|card/i;

/** Deep-copies `value`, replacing values under sensitive keys. Use for audit metadata. */
export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, depth + 1));
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) ? REDACTED : redactSensitive(entry, depth + 1);
    }
    return result;
  }
  return value;
}

/** `jane.doe@school.org` → `j***@school.org`. For the rare log line that needs a hint. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return domain === '' ? REDACTED : `${local.slice(0, 1)}***@${domain}`;
}

/** `+919876543210` → `********3210`. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length <= 4 ? REDACTED : `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}
