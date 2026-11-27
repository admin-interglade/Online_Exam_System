import { env } from '@/app/configuration/env';

/** Keys whose values are never written to logs, matched case-insensitively. */
const SENSITIVE_KEY_PATTERN = /pass(word)?|token|secret|authorization|cookie|session|otp|pin/i;
const REDACTED = '[redacted]';
const MAX_DEPTH = 4;

function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : redact(inner, depth + 1),
    ]),
  );
}

/**
 * The approved development log channel. Writes nothing in production builds and redacts
 * sensitive keys, so debug detail never reaches end users or production consoles.
 * Use this instead of console.* anywhere in the app.
 */
export const logger = {
  warn(message: string, context?: unknown): void {
    if (env.isDevelopment) console.warn(`[OES] ${message}`, redact(context));
  },
  error(message: string, context?: unknown): void {
    if (env.isDevelopment) console.error(`[OES] ${message}`, redact(context));
  },
};
