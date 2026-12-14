import { sanitizeString } from './log-sanitizer.js';

/**
 * The attribute names a span may carry (docs/apm-tracing-metrics-api.md, decision 2). It is an
 * allow-list on purpose: an attribute that is not here is dropped, so a span can never carry a
 * user id, e-mail, answer, question text, token, card data or snapshot, whoever calls `withSpan`.
 */
export const ALLOWED_SPAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  'service',
  'environment',
  'operation',
  'route',
  'method',
  'status',
  'status_class',
  'queue',
  'worker',
  'provider',
  'level',
  'entity_type',
  'outcome',
  'result',
  'channel',
  'purpose',
  'db_operation',
  'db_system',
  'cache_operation',
  'cache_category',
  'message_type',
  'retry_count',
  'delivery_count',
  'batch_size',
  'item_count',
  'duration_budget_ms',
  'oes.correlation_id',
  'oes.request_id',
]);

export type SpanAttributeValue = string | number | boolean;
export type SpanAttributes = Readonly<Record<string, SpanAttributeValue | null | undefined>>;

const MAX_VALUE_LENGTH = 120;

/** Keeps allowed, non-empty attributes; strings are sanitized and shortened. */
export function safeSpanAttributes(
  attributes: SpanAttributes | undefined,
): Record<string, SpanAttributeValue> {
  const safe: Record<string, SpanAttributeValue> = {};
  if (!attributes) return safe;
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue;
    if (!ALLOWED_SPAN_ATTRIBUTES.has(key)) continue;
    if (typeof value === 'string') {
      safe[key] = sanitizeString(value).slice(0, MAX_VALUE_LENGTH);
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) safe[key] = value;
    } else {
      safe[key] = value;
    }
  }
  return safe;
}

/**
 * What a failed span records: the error class and a short code, never the message. Error messages
 * can carry values (a duplicate-key detail names the e-mail address, a failed query its
 * parameters), so free text does not belong on a span; the full error is in the structured logs,
 * where the trace id leads to it.
 */
export function safeErrorSummary(error: unknown): { type: string; message: string } {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const type = error.name || 'Error';
    return {
      type,
      message: typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? code : type,
    };
  }
  return { type: 'UnknownError', message: 'UnknownError' };
}
