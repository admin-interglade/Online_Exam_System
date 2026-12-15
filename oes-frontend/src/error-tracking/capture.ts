import {
  captureException as sentryCaptureException,
  withScope as sentryWithScope,
} from '@sentry/react';

import { type ApiError } from '@/services/api/api-error';

import { currentErrorContext } from './error-context';
import { safeRoute, sanitizeForTracking, tagValue } from './error-sanitizer';
import { fingerprintFor, priorityFor, type SeverityLevel } from './priority';
import { isErrorTrackingEnabled, noteDropped } from './runtime';

/**
 * The one way the app reports an error. Filters what is not an application failure, de-duplicates
 * (one error object is reported once; the same failure repeating is reported once per window),
 * attaches the safe context and never throws or waits.
 */
export interface CaptureContext {
  operation?: string;
  /** `react-render`, `api`, `global`, `route`, `exam-runner`, `logger`... */
  component?: string;
  level?: SeverityLevel;
  correlationId?: string;
  requestId?: string;
  route?: string;
  errorCode?: string;
  statusCode?: number;
  method?: string;
  /** React component stack: component names only, capped. */
  componentStack?: string;
  extra?: Record<string, unknown>;
}

const captured = new WeakSet<object>();
const recent = new Map<string, number>();
const DEDUPE_WINDOW_MS = 10_000;
const MAX_RECENT = 200;

export function wasCaptured(error: unknown): boolean {
  return typeof error === 'object' && error !== null && captured.has(error);
}

export function markCaptured(error: unknown): void {
  if (typeof error === 'object' && error !== null) captured.add(error);
}

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === 'string') return new Error(value);
  try {
    return new Error(
      `Non-error thrown: ${JSON.stringify(sanitizeForTracking(value)).slice(0, 200)}`,
    );
  } catch {
    return new Error('Non-error thrown');
  }
}

/** True for failures that are normal and never worth an issue. */
export function isIgnorableError(error: Error): boolean {
  const text = `${error.name}: ${error.message}`;
  return (
    error.name === 'AbortError' ||
    error.name === 'CanceledError' ||
    /ResizeObserver loop/i.test(text) ||
    /^Script error\.?$/i.test(error.message) ||
    /Non-Error promise rejection captured/i.test(text) ||
    /chrome-extension:|moz-extension:|safari-extension:/i.test(error.stack ?? '')
  );
}

/** A lazy route chunk that failed to load (a deployment replaced it, or the network dropped). */
export function isChunkLoadError(error: Error): boolean {
  return (
    error.name === 'ChunkLoadError' ||
    /Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
      error.message,
    )
  );
}

function dedupeKey(error: Error, ctx: CaptureContext): string {
  return [
    error.name,
    error.message.replace(/\d+/g, 'N').slice(0, 80),
    ctx.operation ?? '',
    ctx.component ?? '',
  ].join('|');
}

function seenRecently(key: string, windowMs: number, now = Date.now()): boolean {
  const last = recent.get(key);
  if (last !== undefined && now - last < windowMs) return true;
  if (recent.size >= MAX_RECENT) {
    for (const [k, at] of recent) {
      if (now - at >= windowMs) recent.delete(k);
    }
    if (recent.size >= MAX_RECENT) recent.clear();
  }
  recent.set(key, now);
  return false;
}

/** Test seam: forget what was reported. */
export function resetCaptureState(): void {
  recent.clear();
}

/**
 * Reports an error. Returns the event id, or null when it was filtered, a duplicate, or error
 * tracking is off.
 */
export function captureError(error: unknown, ctx: CaptureContext = {}): string | null {
  try {
    if (!isErrorTrackingEnabled()) return null;
    if (wasCaptured(error)) {
      noteDropped('already-captured');
      return null;
    }
    const err = toError(error);
    if (isIgnorableError(err)) {
      noteDropped('ignored');
      return null;
    }
    if (seenRecently(dedupeKey(err, ctx), DEDUPE_WINDOW_MS)) {
      markCaptured(error);
      noteDropped('duplicate');
      return null;
    }
    markCaptured(error);
    markCaptured(err);

    const level: SeverityLevel = ctx.level ?? 'error';
    const base = currentErrorContext({
      correlationId: ctx.correlationId,
      requestId: ctx.requestId,
      route: ctx.route,
    });
    const tags: Record<string, string> = {
      ...base.tags,
      error_type: tagValue(err.name, 80) ?? 'Error',
    };
    const set = (key: string, value: unknown) => {
      const text = tagValue(value, 120);
      if (text) tags[key] = text;
    };
    set('operation', ctx.operation);
    set('component', ctx.component);
    set('error.code', ctx.errorCode);
    set('http.status_code', ctx.statusCode);
    set('http.method', ctx.method);
    tags.priority = priorityFor(level, ctx.operation, ctx.component);
    tags.severity = level;

    let eventId: string | null = null;
    sentryWithScope((scope) => {
      scope.setLevel(level);
      scope.setTags(tags);
      scope.setUser(base.user);
      for (const [name, value] of Object.entries(base.contexts)) scope.setContext(name, value);
      scope.setFingerprint(
        fingerprintFor({
          errorClass: err.name,
          errorCode: ctx.errorCode,
          operation: ctx.operation,
          route: ctx.route ?? tags.route,
          component: ctx.component,
          message: err.message,
        }),
      );
      if (ctx.componentStack) {
        scope.setContext('react', { componentStack: ctx.componentStack.slice(0, 1_500) });
      }
      if (ctx.extra) scope.setExtras(sanitizeForTracking(ctx.extra) as Record<string, unknown>);
      eventId = sentryCaptureException(err);
    });
    return eventId;
  } catch {
    return null;
  }
}

export interface ApiFailureMeta {
  operation?: string;
  route?: string;
  method?: string;
  correlationId?: string;
  requestId?: string;
  /** The call is part of the exam (paper load, answer save/sync, submit): network failures matter. */
  critical?: boolean;
}

/**
 * What an API failure is worth: a server failure (5xx) is an error; a network failure of an
 * exam-critical call is a warning; everything the user caused or the app handles on its own
 * (validation, 401/403/404/409/429, cancelled) is not an application failure.
 */
export function classifyApiFailure(
  kind: ApiError['kind'],
  status: number | undefined,
  critical: boolean,
): SeverityLevel | null {
  if (kind === 'server' || (status !== undefined && status >= 500)) return 'error';
  if ((kind === 'network' || kind === 'timeout') && critical) return 'warning';
  if (kind === 'unknown' && status === undefined) return null;
  return null;
}

/**
 * Operations whose calls describe one student's activity (admin support lookups). Their failures
 * are reported as a bare error: no request, response or cause, only the safe context.
 */
function isSensitiveOperation(operation: string | undefined): boolean {
  return operation !== undefined && operation.startsWith('support.');
}

export function reportApiError(error: ApiError, meta: ApiFailureMeta = {}): string | null {
  try {
    const level = classifyApiFailure(error.kind, error.status, meta.critical ?? false);
    if (level === null) return null;
    const route = meta.route ? safeRoute(meta.route) : undefined;
    // Network failures repeat while offline: one report per operation per minute.
    if (level === 'warning' && seenRecently(`net|${meta.operation ?? route ?? ''}`, 60_000)) {
      noteDropped('duplicate');
      return null;
    }
    const subject = isSensitiveOperation(meta.operation)
      ? Object.assign(new Error(`API ${error.kind} failure`), { name: 'ApiError' })
      : error;
    return captureError(subject, {
      operation: meta.operation,
      component: 'api',
      level,
      correlationId: error.correlationId ?? meta.correlationId,
      requestId: error.requestId ?? meta.requestId,
      route,
      errorCode: error.code ?? error.kind,
      statusCode: error.status,
      method: meta.method,
    });
  } catch {
    return null;
  }
}
