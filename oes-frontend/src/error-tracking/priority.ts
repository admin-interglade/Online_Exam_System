/**
 * Priority and grouping rules (backend docs/error-tracking-api.md decision 4). Pure functions, so
 * they are testable without the SDK.
 */
export type SeverityLevel = 'info' | 'warning' | 'error' | 'fatal';
export type Priority = 'P0' | 'P1' | 'P2' | 'P3';

const P0_OPERATIONS = ['exam.submit', 'exam.finalize', 'submission'];
const P1_OPERATIONS = [
  'exam.start',
  'exam.resume',
  'exam.paper',
  'exam.questions',
  'exam.answer',
  'exam.answers',
  'player_init',
  'payment',
  'auth.login',
];

function startsWithAny(value: string, prefixes: readonly string[]): boolean {
  return prefixes.some(
    (prefix) => value === prefix || value.startsWith(`${prefix}.`) || value.startsWith(prefix),
  );
}

export function priorityFor(
  level: SeverityLevel,
  operation: string | undefined,
  component: string | undefined,
): Priority {
  const op = operation ?? '';
  if (level === 'fatal') return 'P0';
  if (level === 'info') return 'P3';
  if (startsWithAny(op, P0_OPERATIONS)) return level === 'error' ? 'P0' : 'P1';
  if (startsWithAny(op, P1_OPERATIONS)) return level === 'error' ? 'P1' : 'P2';
  if (component === 'react-render' && op.startsWith('exam')) return 'P1';
  if (level === 'warning') return 'P3';
  return component === 'react-render' || component === 'api' ? 'P2' : 'P3';
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_HEX = /\b[0-9a-f]{16,}\b/gi;
const NUMBERS = /\d+/g;

/** A message with ids and numbers normalised, so it can take part in a grouping key. */
export function normalizeMessage(message: string): string {
  return message.replace(UUID, ':id').replace(LONG_HEX, ':id').replace(NUMBERS, 'N').slice(0, 120);
}

/**
 * One failing route/operation is ONE issue, not one issue per student or attempt: the key is
 * the error class, the code, the operation (or route template) and the component.
 */
export function fingerprintFor(parts: {
  errorClass: string;
  errorCode?: string;
  operation?: string;
  route?: string;
  component?: string;
  message?: string;
}): string[] {
  const where = parts.operation ?? parts.route ?? '';
  const key = [parts.errorClass, parts.errorCode ?? '', where, parts.component ?? ''];
  if (parts.errorCode === undefined && parts.operation === undefined && parts.message) {
    key.push(normalizeMessage(parts.message));
  }
  return key;
}
