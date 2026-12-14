import { getRequestContext, type LogFields } from '../observability/request-context.js';
import { currentTraceIds } from '../observability/tracing.js';

import { normalizeMessage, sanitizeForTracking } from './error-sanitizer.js';
import { computePriority, type Priority, type TrackedLevel } from './priority.js';

/** What a call site may tell the tracker about an error. Everything here is already safe. */
export interface ErrorTrackingInput {
  readonly level?: TrackedLevel;
  /** `database | redis | queue | payment | email | sms | storage | integration | worker ...`. */
  readonly component?: string;
  /** The business operation, e.g. `exam.submit`, `queue.process`, `payment.verify`. */
  readonly operation?: string;
  /** Route TEMPLATE, never a URL with ids. */
  readonly route?: string;
  readonly method?: string;
  readonly statusCode?: number;
  readonly durationMs?: number;
  readonly errorCode?: string;
  readonly provider?: string;
  readonly examLevel?: string;
  readonly examState?: string;
  readonly queue?: string;
  readonly worker?: string;
  readonly messageId?: string;
  readonly jobId?: string;
  readonly retryCount?: number;
  readonly deadLetter?: boolean;
  /** Security events: at most this many reports per fingerprint per minute (default 10). */
  readonly throttlePerMinute?: number;
  /** Extra tags for an alert rule; the values are low-cardinality. */
  readonly tags?: Readonly<Record<string, string>>;
}

export interface BuiltErrorContext {
  readonly level: TrackedLevel;
  readonly priority: Priority;
  readonly tags: Record<string, string>;
  readonly user: { id: string; role?: string } | undefined;
  readonly contexts: Record<string, Record<string, unknown>>;
  readonly fingerprint: string[];
}

const MAX_TAG = 200;

function tag(
  tags: Record<string, string>,
  key: string,
  value: string | number | boolean | undefined | null,
): void {
  if (value === undefined || value === null || value === '') return;
  tags[key] = String(value).slice(0, MAX_TAG);
}

export function errorClassOf(error: unknown): string {
  if (error instanceof Error) return error.name === 'Error' ? error.constructor.name : error.name;
  return typeof error;
}

export function errorCodeOf(error: unknown, explicit: string | undefined): string | undefined {
  if (explicit) return explicit;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return code;
  return typeof code === 'number' ? String(code) : undefined;
}

/**
 * The grouping key (decision 4). Error class + code + operation (or route template) + component:
 * one failing operation is one issue, not one issue per student, attempt or message. Ids and
 * numbers in messages never reach it. An unexpected exception without a code also keeps the
 * normalized message, so two different bugs in the same route stay apart.
 */
export function fingerprintFor(error: unknown, input: ErrorTrackingInput): string[] {
  const code = errorCodeOf(error, input.errorCode);
  const parts = [errorClassOf(error), code ?? '', input.operation ?? input.route ?? '', input.component ?? ''];
  if (!code && error instanceof Error) parts.push(normalizeMessage(error.message).slice(0, 120));
  return parts;
}

function examFields(fields: LogFields | undefined): Record<string, unknown> {
  if (!fields) return {};
  const exam: Record<string, unknown> = {};
  if (fields.examId) exam.examId = fields.examId;
  if (fields.examCycleId) exam.examCycleId = fields.examCycleId;
  if (fields.attemptId) exam.attemptId = fields.attemptId;
  if (fields.questionId) exam.questionId = fields.questionId;
  return exam;
}

/** Builds the tags, user and contexts of one report from the call site and the active context. */
export function buildErrorContext(error: unknown, input: ErrorTrackingInput): BuiltErrorContext {
  const context = getRequestContext();
  const fields = context?.fields;
  const level: TrackedLevel = input.level ?? 'error';
  const operation = input.operation ?? fields?.operation;
  const priority = computePriority({
    level,
    operation,
    component: input.component,
    statusCode: input.statusCode,
    deadLetter: input.deadLetter,
  });

  const tags: Record<string, string> = {};
  tag(tags, 'priority', priority);
  tag(tags, 'operation', operation);
  tag(tags, 'component', input.component);
  tag(tags, 'route', input.route);
  tag(tags, 'http.method', input.method);
  tag(tags, 'http.status_code', input.statusCode);
  tag(tags, 'error.code', errorCodeOf(error, input.errorCode));
  tag(tags, 'error.type', errorClassOf(error));
  tag(tags, 'exam.level', input.examLevel);
  tag(tags, 'queue', input.queue ?? fields?.queueName);
  tag(tags, 'worker', input.worker);
  tag(tags, 'provider', input.provider ?? fields?.provider);
  tag(tags, 'dead_letter', input.deadLetter ? 'true' : undefined);
  tag(tags, 'correlation_id', context?.correlationId);
  tag(tags, 'request_id', context?.requestId);
  const trace = currentTraceIds();
  tag(tags, 'trace_id', trace?.traceId);
  tag(tags, 'span_id', trace?.spanId);
  for (const [key, value] of Object.entries(input.tags ?? {})) tag(tags, key, value);

  const principal = context?.principal;
  const role = principal?.roles[0];
  const user = principal ? { id: principal.userId, ...(role ? { role } : {}) } : undefined;

  const contexts: Record<string, Record<string, unknown>> = {};
  const exam = { ...examFields(fields), examLevel: input.examLevel, examState: input.examState, operation };
  if (Object.values(exam).some((value) => value !== undefined)) {
    contexts.exam = sanitizeForTracking(exam);
  }
  const queue = {
    queueName: input.queue ?? fields?.queueName,
    messageId: input.messageId ?? fields?.messageId,
    jobId: input.jobId ?? fields?.jobId,
    retryCount: input.retryCount ?? fields?.retryCount,
  };
  if (Object.values(queue).some((value) => value !== undefined)) {
    contexts.queue = sanitizeForTracking(queue);
  }
  if (input.durationMs !== undefined) contexts.timing = { durationMs: Math.round(input.durationMs) };

  return {
    level,
    priority,
    tags,
    user,
    contexts,
    fingerprint: fingerprintFor(error, { ...input, ...(operation ? { operation } : {}) }),
  };
}

export interface ClassifiedComponent {
  readonly component: string;
  readonly provider?: string;
}

/**
 * Which part of the system an error came from, judged from the error itself (decision 3):
 * provider failures, PostgreSQL, Redis, timeouts. Anything else is plain application code.
 */
export function classifyComponent(error: unknown): ClassifiedComponent {
  if (error instanceof Error) {
    const { provider, kind } = error as { provider?: unknown; kind?: unknown };
    if (error.name === 'ProviderError' && typeof provider === 'string') {
      const lower = provider.toLowerCase();
      const component = /pay|razorpay|stripe|gateway/.test(lower)
        ? 'payment'
        : /mail|ses|smtp/.test(lower)
          ? 'email'
          : /sms|whatsapp|twilio/.test(lower)
            ? 'sms'
            : /s3|storage|bucket/.test(lower)
              ? 'storage'
              : 'integration';
      return { component, provider };
    }
    const code = (error as { code?: unknown }).code;
    // PostgreSQL: pg's DatabaseError and SQLSTATE classes (connection, resources, locks).
    if (
      error.name === 'DatabaseError' ||
      (typeof code === 'string' && /^(08|40|53|55|57|58|XX)[0-9A-Z]{3}$/.test(code))
    ) {
      return { component: 'database' };
    }
    if (/redis/i.test(error.name) || /redis/i.test((error.stack ?? '').slice(0, 400))) {
      return { component: 'redis' };
    }
    if (error.name === 'TimeoutError' || kind === 'timeout') return { component: 'integration' };
  }
  return { component: 'app' };
}
