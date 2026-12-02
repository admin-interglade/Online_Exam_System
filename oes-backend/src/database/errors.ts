/** PostgreSQL SQLSTATE for `unique_violation`. */
const UNIQUE_VIOLATION = '23505';

/**
 * Returns the violated constraint (or index) name when `error` is a PostgreSQL unique
 * violation, otherwise `null`. Services use it to turn a lost race on a unique key into a
 * clear 409 instead of a generic 500.
 */
export function uniqueViolationConstraint(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (code !== UNIQUE_VIOLATION) return null;
  return typeof constraint === 'string' ? constraint : '';
}
