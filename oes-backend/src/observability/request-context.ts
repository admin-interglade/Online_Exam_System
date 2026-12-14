import { AsyncLocalStorage } from 'node:async_hooks';

import type { Logger } from 'pino';

import type { Principal } from '../common/security/principal.js';

import { newCorrelationId } from './correlation.js';

/**
 * Per-operation context available anywhere in the call chain (services, repositories,
 * integration clients, audit, the logger) without passing it through every function. It is opened
 * for an HTTP request (`requestContext` middleware) and for background work (`runWithCorrelation`:
 * queue messages, pollers, timers).
 */
export interface RequestContext {
  /** The business operation this work belongs to (docs/structured-logging-api.md). */
  readonly correlationId: string;
  readonly ip: string;
  readonly userAgent: string | undefined;
  principal: Principal | null;
  /** This HTTP request's own id; absent for background work. */
  readonly requestId?: string;
  /** Overrides the `service` field of log lines (e.g. `evaluation-worker`). */
  readonly service?: string;
  /** The request-scoped logger, when there is one (it already carries the ids). */
  readonly log?: Logger;
  /** Business identifiers added to every line written in this context. */
  fields?: LogFields;
}

/** Optional business identifiers that every log line of an operation carries. */
export interface LogFields {
  attemptId?: string;
  examId?: string;
  examCycleId?: string;
  questionId?: string;
  queueName?: string;
  messageId?: string;
  jobId?: string;
  retryCount?: number;
  operation?: string;
  provider?: string;
  userId?: string;
  role?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function getCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/** Adds business identifiers (attemptId, examId ...) to every later log line of this operation. */
export function setLogFields(fields: LogFields): void {
  const context = storage.getStore();
  if (context) context.fields = { ...context.fields, ...fields };
}

export interface BackgroundOperation {
  /** Reuse the id of the message or job that started this work; a new one is minted otherwise. */
  readonly correlationId?: string | null | undefined;
  readonly requestId?: string | null | undefined;
  /** Log `service` name, e.g. `evaluation-worker`. */
  readonly service?: string;
  readonly fields?: LogFields;
}

/**
 * Runs background work (a queue message, one tick of a poller, a timer) as one operation: every
 * log line, outbox event and audit record written inside carries the same correlation id.
 */
export function runWithCorrelation<T>(operation: BackgroundOperation, fn: () => T): T {
  return storage.run(
    {
      correlationId: operation.correlationId ?? newCorrelationId(),
      ...(operation.requestId ? { requestId: operation.requestId } : {}),
      ...(operation.service ? { service: operation.service } : {}),
      ip: 'background',
      userAgent: undefined,
      principal: null,
      ...(operation.fields ? { fields: { ...operation.fields } } : {}),
    },
    fn,
  );
}

/**
 * Runs `fn` inside the current operation with extra identifiers (attemptId, jobId ...) on every
 * log line. Outside any operation it opens a new one. The correlation id never changes.
 */
export function runWithFields<T>(fields: LogFields, fn: () => T): T {
  const current = storage.getStore();
  if (!current) return runWithCorrelation({ fields }, fn);
  return storage.run({ ...current, fields: { ...current.fields, ...fields } }, fn);
}
