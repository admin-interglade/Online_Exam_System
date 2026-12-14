import {
  type Breadcrumb,
  type BreadcrumbHint,
  type BrowserOptions,
  close as sentryClose,
  type ErrorEvent,
  flush as sentryFlush,
  init as sentryInit,
} from '@sentry/react';

import { setLogSink } from '@/services/logger';

import { setBreadcrumbsActive } from './breadcrumbs';
import { ENVIRONMENT, RELEASE } from './error-context';
import { currentErrorContext } from './error-context';
import { cleanText, safeRoute, sanitizeForTracking, stillLooksSecret } from './error-sanitizer';
import { installGlobalHandlers } from './global-handlers';
import { installLogBridge } from './log-bridge';
import { fingerprintFor, priorityFor, type SeverityLevel } from './priority';
import { noteDropped, RateLimiter, resetRuntime, setErrorTrackingEnabled } from './runtime';

/**
 * Starts the browser error tracker (backend docs/error-tracking-api.md). Errors only: no tracing,
 * no session replay, no performance data (OES-116 owns those). It is a true no-op without a DSN
 * and in tests, and a failure here never stops the application from starting.
 */
export interface InitOptions {
  /** Overrides `VITE_SENTRY_DSN` (tests, previews). */
  dsn?: string;
  /** A replacement transport (tests use a fake one: the network is never called). */
  transport?: BrowserOptions['transport'];
  tunnel?: string;
  /** Events per minute for the whole page, and per issue. */
  maxEventsPerMinute?: number;
  maxEventsPerIssue?: number;
  /** Where to attach the browser's own error events (defaults to `window`). */
  target?: Window;
}

const DROPPED_INTEGRATIONS = new Set(['GlobalHandlers', 'Breadcrumbs', 'BrowserSession']);
const IGNORE_ERRORS: (string | RegExp)[] = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  'AbortError',
  'CanceledError',
  /Non-Error promise rejection captured/i,
];
const DENY_URLS: (string | RegExp)[] = [
  /^chrome-extension:\/\//i,
  /^moz-extension:\/\//i,
  /^safari-extension:\/\//i,
  /^safari-web-extension:\/\//i,
];

let uninstallers: (() => void)[] = [];

/** Removes anything that identifies a person or carries content from an outgoing event. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const level = (event.level ?? 'error') as SeverityLevel;

  // Request: only the method and the route template (no headers, cookies, body, query string).
  if (event.request) {
    event.request = {
      ...(event.request.method ? { method: event.request.method } : {}),
      ...(event.request.url ? { url: safeRoute(event.request.url) } : {}),
    };
  }

  // User: id and role only (no e-mail, username or IP).
  const context = currentErrorContext();
  event.user = context.user ?? undefined;

  const tags: Record<string, string | undefined> = {
    ...context.tags,
    ...(sanitizeForTracking(event.tags) as Record<string, string>),
  };
  event.tags = tags;
  event.contexts = {
    ...context.contexts,
    ...(sanitizeForTracking(event.contexts) as ErrorEvent['contexts']),
  };
  if (event.extra) event.extra = sanitizeForTracking(event.extra) as Record<string, unknown>;
  if (event.message) event.message = cleanText(event.message);
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(sanitizeBreadcrumb);
  }
  for (const value of event.exception?.values ?? []) {
    if (value.value) value.value = cleanText(value.value);
  }

  const first = event.exception?.values?.[0];
  tags.priority ??= priorityFor(level, tags.operation, tags.component);
  tags.severity ??= level;
  event.fingerprint ??= fingerprintFor({
    errorClass: first?.type ?? 'Error',
    errorCode: tags['error.code'],
    operation: tags.operation,
    component: tags.component ?? 'global',
    message: first?.value,
  });
  return event;
}

function sanitizeBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  const out: Breadcrumb = { ...crumb };
  if (out.message) out.message = cleanText(out.message, 120);
  if (out.data) {
    const data = sanitizeForTracking(out.data) as Record<string, unknown>;
    for (const key of ['from', 'to', 'url']) {
      const value = data[key];
      if (typeof value === 'string') data[key] = safeRoute(value);
    }
    out.data = data;
  }
  return out;
}

export function initErrorTracking(options: InitOptions = {}): boolean {
  try {
    const dsn = options.dsn ?? import.meta.env.VITE_SENTRY_DSN?.trim();
    if (!dsn) return false;
    // Tests never report unless a test passes its own DSN and fake transport.
    if (import.meta.env.MODE === 'test' && options.dsn === undefined) return false;

    const overall = new RateLimiter(options.maxEventsPerMinute ?? 30);
    const perIssue = new Map<string, RateLimiter>();
    const perIssueLimit = options.maxEventsPerIssue ?? 10;

    sentryInit({
      dsn,
      release: RELEASE,
      environment: ENVIRONMENT,
      // No user, cookie, header, body or query-string collection by the SDK itself.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
      },
      tracesSampleRate: 0,
      maxBreadcrumbs: 50,
      attachStacktrace: false,
      normalizeDepth: 4,
      ignoreErrors: IGNORE_ERRORS,
      denyUrls: DENY_URLS,
      tunnel: options.tunnel ?? (import.meta.env.VITE_SENTRY_TUNNEL?.trim() || undefined),
      ...(options.transport ? { transport: options.transport } : {}),
      integrations: (defaults) =>
        defaults.filter((integration) => !DROPPED_INTEGRATIONS.has(integration.name)),
      beforeBreadcrumb: (crumb: Breadcrumb, _hint?: BreadcrumbHint) => {
        if (['console', 'ui.click', 'ui.input', 'fetch', 'xhr'].includes(crumb.category ?? '')) {
          return null;
        }
        return sanitizeBreadcrumb(crumb);
      },
      beforeSend: (event: ErrorEvent) => {
        try {
          if (!overall.allow()) {
            noteDropped('rate-limit');
            return null;
          }
          const scrubbed = scrubEvent(event);
          const issue = (scrubbed.fingerprint ?? []).join('|');
          let limiter = perIssue.get(issue);
          if (!limiter) {
            if (perIssue.size > 200) perIssue.clear();
            limiter = new RateLimiter(perIssueLimit);
            perIssue.set(issue, limiter);
          }
          if (!limiter.allow()) {
            noteDropped('issue-rate-limit');
            return null;
          }
          // Last line of defence: an event that still looks like it holds a secret is dropped.
          if (stillLooksSecret(JSON.stringify(scrubbed))) {
            noteDropped('secret-detected');
            return null;
          }
          return scrubbed;
        } catch {
          noteDropped('scrub-failed');
          return null;
        }
      },
    });

    setErrorTrackingEnabled(true);
    setBreadcrumbsActive(true);
    uninstallers.push(installLogBridge());
    uninstallers.push(installGlobalHandlers(options.target ?? window));
    return true;
  } catch {
    // The tracker is optional: the app must start without it.
    setErrorTrackingEnabled(false);
    setBreadcrumbsActive(false);
    return false;
  }
}

/** Sends what is queued (used when the page is hidden). */
export async function flushErrorTracking(timeoutMs = 2_000): Promise<void> {
  try {
    await sentryFlush(timeoutMs);
  } catch {
    // Never throws.
  }
}

/** Test seam: stops reporting and forgets all state. */
export async function closeErrorTracking(): Promise<void> {
  for (const stop of uninstallers) stop();
  uninstallers = [];
  setLogSink(null);
  setBreadcrumbsActive(false);
  resetRuntime();
  try {
    await sentryClose(0);
  } catch {
    // Nothing to close.
  }
}
