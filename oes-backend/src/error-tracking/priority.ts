/**
 * Error severity and business priority (docs/error-tracking-api.md decision 4). Pure functions:
 * the same error always gets the same priority, so an alert rule can rely on the `priority` tag.
 */
export type TrackedLevel = 'info' | 'warning' | 'error' | 'fatal';
export type Priority = 'P0' | 'P1' | 'P2' | 'P3';

/** Operations whose failure stops a student's exam or loses data. */
const DATA_INTEGRITY_OPERATIONS = /^(exam\.(submit|finalize|auto-submit|force-submit)|evaluation\.publish)/;
/** Operations a student is waiting on during an exam or a payment. */
const EXAM_CRITICAL_OPERATIONS =
  /^(exam\.|attempt\.|evaluation\.|payment\.|queue\.dead-letter|worker\.evaluation)/;

export interface PriorityInput {
  readonly level: TrackedLevel;
  readonly operation?: string | undefined;
  readonly component?: string | undefined;
  readonly statusCode?: number | undefined;
  /** True for a message that reached the dead-letter queue. */
  readonly deadLetter?: boolean | undefined;
}

export function computePriority(input: PriorityInput): Priority {
  const operation = input.operation ?? '';
  if (input.level === 'fatal') return 'P0';
  if (DATA_INTEGRITY_OPERATIONS.test(operation) && input.level === 'error') return 'P0';
  if (input.level === 'info') return 'P3';
  if (input.level === 'warning') return 'P3';
  if (EXAM_CRITICAL_OPERATIONS.test(operation) || input.component === 'payment') return 'P1';
  if (input.component === 'database' || input.deadLetter) return 'P1';
  if (input.statusCode !== undefined && input.statusCode >= 500) return 'P2';
  return input.component === 'frontend-ui' ? 'P3' : 'P2';
}

/** The default level of an HTTP status: 5xx are errors, everything below is not reported. */
export function levelForStatus(statusCode: number): TrackedLevel | null {
  return statusCode >= 500 ? 'error' : null;
}
