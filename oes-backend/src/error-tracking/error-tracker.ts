import type { Breadcrumb, ErrorEvent, NodeOptions } from '@sentry/node';
import * as Sentry from '@sentry/node';

import { M } from '../observability/metric-names.js';
import { getMetrics } from '../observability/metrics.js';
import { getRequestContext, type RequestContext } from '../observability/request-context.js';

import { buildErrorContext, type ErrorTrackingInput } from './error-context.js';
import {
  containsSecret,
  normalizeMessage,
  sanitizeForTracking,
  scrubText,
} from './error-sanitizer.js';

/**
 * The error tracker (docs/error-tracking-api.md). One small facade over the Sentry SDK that:
 *
 * - is a true no-op without a DSN (and never initializes the SDK then),
 * - never throws and never waits: `captureException` queues the event and returns,
 * - sanitizes everything in `beforeSend` / `beforeBreadcrumb` and drops an event that still looks
 *   like it carries a secret,
 * - marks reported errors so the Express handler, the queue consumer and the process handlers
 *   never report the same error twice,
 * - rate limits itself (per process and per fingerprint) so an error storm cannot flood the
 *   transport or the network,
 * - keeps breadcrumbs per request or job context instead of in the shared SDK scope, so two
 *   students' requests never see each other's trail.
 *
 * Errors only: tracing belongs to OpenTelemetry (OES-116), so `tracesSampleRate` is 0.
 */
export interface ErrorTrackerOptions {
  /** Without a DSN the tracker is disabled. */
  readonly dsn?: string | undefined;
  readonly environment: string;
  /** The release version id (`2026.10.30.1`); the release is `<service>@<version>`. */
  readonly version: string;
  /** `api` for the HTTP process; workers override it per event. */
  readonly service: string;
  /** Force off (tests, local development without a DSN). */
  readonly enabled?: boolean;
  /** Replaces the network transport (tests). */
  readonly transport?: NodeOptions['transport'];
  readonly maxEventsPerMinute?: number;
  readonly maxPerFingerprintPerMinute?: number;
  readonly maxBreadcrumbs?: number;
}

const DEFAULT_MAX_PER_MINUTE = 30;
const DEFAULT_MAX_PER_FINGERPRINT = 10;
const DEFAULT_MAX_BREADCRUMBS = 50;
const WINDOW_MS = 60_000;
/** Cancelled or client-gone requests are not application errors. */
const IGNORED_ERRORS: (string | RegExp)[] = [/^AbortError/, 'ECONNRESET', 'EPIPE', 'aborted'];

interface TrackedMark {
  eventId: string | undefined;
}

/** Errors already reported (or deliberately skipped): the same object is never sent twice. */
const reported = new WeakMap<object, TrackedMark>();
/** The operation an error passed through first (set by the service instrumentation). */
const operations = new WeakMap<object, string>();
/** Breadcrumbs per request or job context. */
const trails = new WeakMap<RequestContext, Breadcrumb[]>();
/** Breadcrumbs written outside any context (start-up, timers without a context). */
const processTrail: Breadcrumb[] = [];

export function noteErrorOperation(error: unknown, operation: string): void {
  if (error !== null && typeof error === 'object' && !operations.has(error)) {
    operations.set(error, operation);
  }
}

export function operationOfError(error: unknown): string | undefined {
  return error !== null && typeof error === 'object' ? operations.get(error) : undefined;
}

export function sentryEventIdOf(error: unknown): string | undefined {
  return error !== null && typeof error === 'object' ? reported.get(error)?.eventId : undefined;
}

export function isErrorTracked(error: unknown): boolean {
  return error !== null && typeof error === 'object' && reported.has(error);
}

class SlidingCounter {
  private stamps: number[] = [];
  /** True when another event fits in the window (and records it). */
  take(limit: number, now: number): boolean {
    const from = now - WINDOW_MS;
    while (this.stamps.length > 0 && (this.stamps[0] as number) < from) this.stamps.shift();
    if (this.stamps.length >= limit) return false;
    this.stamps.push(now);
    return true;
  }
}

function drop(reason: string): void {
  try {
    getMetrics().increment(M.errorTrackingDropped, { reason });
  } catch {
    // Counting a drop never fails a request.
  }
}

/** The pure part of `beforeSend`: what an event looks like when it leaves. Exported for tests. */
export function scrubEvent(event: ErrorEvent): ErrorEvent | null {
  const clean: ErrorEvent = { ...event };
  // The request object is replaced by method and route only: no URL, query, headers, cookies,
  // body or client address.
  if (clean.request) {
    const url = typeof clean.request.url === 'string' ? clean.request.url.split('?')[0] : undefined;
    clean.request = {
      ...(clean.request.method ? { method: clean.request.method } : {}),
      ...(url ? { url: scrubText(url) } : {}),
    };
  }
  if (clean.user) {
    clean.user = {
      ...(clean.user.id !== undefined ? { id: String(clean.user.id) } : {}),
      ...(typeof clean.user.role === 'string' ? { role: clean.user.role } : {}),
    };
  }
  delete clean.server_name;
  if (clean.message) clean.message = normalizeMessage(clean.message);
  if (clean.exception?.values) {
    clean.exception = {
      values: clean.exception.values.map((value) => ({
        ...value,
        ...(value.value ? { value: scrubText(value.value) } : {}),
      })),
    };
  }
  if (clean.tags) clean.tags = sanitizeForTracking(clean.tags);
  if (clean.extra) clean.extra = sanitizeForTracking(clean.extra);
  if (clean.contexts) {
    // Keep what the SDK knows about the runtime; sanitize what we add.
    clean.contexts = sanitizeForTracking(clean.contexts);
  }
  if (clean.breadcrumbs) {
    clean.breadcrumbs = clean.breadcrumbs.map((crumb) => ({
      ...crumb,
      ...(crumb.message ? { message: scrubText(crumb.message) } : {}),
      ...(crumb.data ? { data: sanitizeForTracking(crumb.data) } : {}),
    }));
  }
  if (containsSecret(clean)) {
    drop('secret_scan');
    return null;
  }
  return clean;
}

export class ErrorTracker {
  readonly enabled: boolean;
  readonly service: string;
  readonly version: string;
  private readonly perProcess = new SlidingCounter();
  private readonly perFingerprint = new Map<string, SlidingCounter>();
  private readonly maxPerMinute: number;
  private readonly maxPerFingerprint: number;
  private readonly maxBreadcrumbs: number;

  constructor(options: ErrorTrackerOptions) {
    this.service = options.service;
    this.version = options.version;
    this.maxPerMinute = options.maxEventsPerMinute ?? DEFAULT_MAX_PER_MINUTE;
    this.maxPerFingerprint = options.maxPerFingerprintPerMinute ?? DEFAULT_MAX_PER_FINGERPRINT;
    this.maxBreadcrumbs = options.maxBreadcrumbs ?? DEFAULT_MAX_BREADCRUMBS;
    let enabled = options.enabled !== false && Boolean(options.dsn);
    if (enabled) {
      try {
        Sentry.init({
          dsn: options.dsn,
          environment: options.environment,
          release: `${options.service}@${options.version}`,
          // Errors only (OES-116 owns traces) and no personal data by default.
          tracesSampleRate: 0,
          sampleRate: 1,
          attachStacktrace: true,
          maxBreadcrumbs: this.maxBreadcrumbs,
          maxValueLength: 1_000,
          normalizeDepth: 5,
          // The OpenTelemetry setup stays with OES-116; only these integrations run.
          defaultIntegrations: false,
          integrations: [
            Sentry.dedupeIntegration(),
            Sentry.linkedErrorsIntegration(),
            Sentry.eventFiltersIntegration(),
          ],
          ignoreErrors: IGNORED_ERRORS,
          beforeSend: (event) => {
            try {
              return scrubEvent(event);
            } catch {
              drop('scrub_failed');
              return null;
            }
          },
          beforeBreadcrumb: (crumb) => this.cleanBreadcrumb(crumb),
          ...(options.transport ? { transport: options.transport } : {}),
        });
      } catch {
        // A broken tracking setup never stops the application from starting.
        enabled = false;
      }
    }
    this.enabled = enabled;
  }

  private cleanBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
    try {
      return {
        ...crumb,
        ...(crumb.message ? { message: scrubText(crumb.message) } : {}),
        ...(crumb.data ? { data: sanitizeForTracking(crumb.data) } : {}),
      };
    } catch {
      return null;
    }
  }

  /** Records a breadcrumb in the trail of the current request or job. */
  addBreadcrumb(category: string, message: string, data?: Record<string, unknown>): void {
    if (!this.enabled) return;
    try {
      const crumb = this.cleanBreadcrumb({
        category,
        message,
        level: 'info',
        timestamp: Date.now() / 1000,
        ...(data ? { data } : {}),
      });
      if (!crumb) return;
      const context = getRequestContext();
      let trail = context ? trails.get(context) : processTrail;
      if (!trail) {
        trail = [];
        if (context) trails.set(context, trail);
      }
      trail.push(crumb);
      if (trail.length > this.maxBreadcrumbs) trail.splice(0, trail.length - this.maxBreadcrumbs);
    } catch {
      // Never changes what the caller gets.
    }
  }

  /**
   * Reports an error and returns the event id, or undefined when it was not sent (disabled,
   * already reported, rate limited). Synchronous and non-blocking; never throws.
   */
  captureException(error: unknown, input: ErrorTrackingInput = {}): string | undefined {
    if (!this.enabled) return undefined;
    try {
      const mark =
        error !== null && typeof error === 'object' ? reported.get(error) : undefined;
      if (mark) {
        drop('duplicate');
        return mark.eventId;
      }
      const operation = input.operation ?? operationOfError(error);
      const built = buildErrorContext(error, { ...input, ...(operation ? { operation } : {}) });
      const now = Date.now();
      const key = built.fingerprint.join('|');
      if (!this.perProcess.take(this.maxPerMinute, now)) {
        drop('rate_limit');
        this.remember(error, undefined);
        return undefined;
      }
      let counter = this.perFingerprint.get(key);
      if (!counter) {
        if (this.perFingerprint.size > 500) this.perFingerprint.clear();
        counter = new SlidingCounter();
        this.perFingerprint.set(key, counter);
      }
      if (!counter.take(input.throttlePerMinute ?? this.maxPerFingerprint, now)) {
        drop('fingerprint_limit');
        this.remember(error, undefined);
        return undefined;
      }

      const context = getRequestContext();
      const trail = context ? trails.get(context) : undefined;
      const releaseComponent = input.worker ?? this.service;
      let eventId: string | undefined;
      Sentry.withScope((scope) => {
        scope.setLevel(built.level);
        scope.setTags(built.tags);
        scope.setTag('service', releaseComponent);
        if (built.user) scope.setUser(built.user);
        for (const [name, value] of Object.entries(built.contexts)) scope.setContext(name, value);
        scope.setFingerprint(built.fingerprint);
        const crumbs = [...processTrail.slice(-10), ...(trail ?? [])].slice(-this.maxBreadcrumbs);
        for (const crumb of crumbs) scope.addBreadcrumb(crumb);
        if (releaseComponent !== this.service) {
          scope.addEventProcessor((event) => {
            event.release = `${releaseComponent}@${this.version}`;
            return event;
          });
        }
        eventId = Sentry.captureException(error);
      });
      this.remember(error, eventId);
      getMetrics().increment(M.errorTrackingEvents, {
        level: built.level,
        component: input.component ?? 'app',
      });
      return eventId;
    } catch {
      drop('sdk_error');
      return undefined;
    }
  }

  /** A message-only report (a dead letter without an exception object, a lockout warning). */
  captureMessage(message: string, input: ErrorTrackingInput = {}): string | undefined {
    return this.captureException(new TrackedMessage(message), input);
  }

  private remember(error: unknown, eventId: string | undefined): void {
    if (error !== null && typeof error === 'object') reported.set(error, { eventId });
  }

  /** Waits (up to `timeoutMs`) for queued events to leave. Used before exit and in tests. */
  async flush(timeoutMs = 2_000): Promise<boolean> {
    if (!this.enabled) return true;
    try {
      return await Sentry.flush(timeoutMs);
    } catch {
      return false;
    }
  }

  async close(timeoutMs = 2_000): Promise<void> {
    if (!this.enabled) return;
    try {
      await Sentry.close(timeoutMs);
    } catch {
      // Shutting down: nothing to do about it.
    }
  }
}

/** The error object used for message-only reports: groups by its message. */
export class TrackedMessage extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackedMessage';
  }
}

const DISABLED = new ErrorTracker({
  enabled: false,
  environment: 'local',
  version: 'dev',
  service: 'api',
});
let current: ErrorTracker = DISABLED;

export function getErrorTracker(): ErrorTracker {
  return current;
}

/** Installs the process-wide tracker (server start-up) or restores the no-op (tests). */
export function setErrorTracker(tracker: ErrorTracker | undefined): void {
  current = tracker ?? DISABLED;
}

/** Shorthand for call sites: report and forget. */
export function captureError(error: unknown, input?: ErrorTrackingInput): string | undefined {
  return current.captureException(error, input);
}

export function trackBreadcrumb(
  category: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  current.addBreadcrumb(category, message, data);
}
