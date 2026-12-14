import { routeTemplate } from '@/services/logger/operations';

import {
  type MetricName,
  MetricsAggregator,
  safeLabelValue,
  toRequestBodies,
} from './performance-metrics';
import { sampleRatioFrom, TraceContexts } from './tracing';

/**
 * Browser monitoring (backend docs/apm-tracing-metrics-api.md, decision 8): records timings and
 * error counts into an in-memory aggregator and ships them every 30 s, and when the page is
 * hidden or closed, to `POST /client-telemetry`. It never blocks the app: sending is
 * fire-and-forget, failures are ignored and nothing is queued beyond the bounded aggregator.
 */

const FLUSH_INTERVAL_MS = 30_000;

export interface MonitoringOptions {
  /** Absolute URL of `POST /client-telemetry`; null = collect nothing, ship nothing. */
  url: string | null;
  /** Test seam: replaces the network send. May throw (ignored). */
  send?: (url: string, body: string) => void;
  flushIntervalMs?: number;
  now?: () => number;
}

function defaultSend(url: string, body: string): void {
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    if (navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
  }
  if (typeof fetch === 'function') {
    void fetch(url, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive: true,
    }).catch(() => undefined);
  }
}

export class FrontendMonitoring {
  readonly aggregator = new MetricsAggregator();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly send: (url: string, body: string) => void;
  private readonly now: () => number;
  /** When the current route navigation started (the exam player's init time is measured from it). */
  private navigationStartedAt: number | null = null;
  private playerReported = false;

  constructor(private readonly options: MonitoringOptions) {
    this.send = options.send ?? defaultSend;
    this.now = options.now ?? (() => performance.now());
  }

  get enabled(): boolean {
    return this.options.url !== null;
  }

  /** Starts the periodic flush. Safe to call twice. */
  start(): void {
    if (!this.enabled || this.timer) return;
    this.timer = setInterval(() => {
      this.flush();
    }, this.options.flushIntervalMs ?? FLUSH_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  duration(name: MetricName, ms: number, labels?: Record<string, string | undefined>): void {
    if (!this.enabled) return;
    try {
      this.aggregator.record(name, ms, labels);
    } catch {
      // Monitoring must never disturb the app.
    }
  }

  count(name: MetricName, labels?: Record<string, string | undefined>): void {
    if (!this.enabled) return;
    try {
      this.aggregator.increment(name, labels);
    } catch {
      // Ignored.
    }
  }

  /** Times an async operation; the duration is recorded whether it succeeds or fails. */
  async time<T>(
    name: MetricName,
    work: () => Promise<T>,
    labels?: Record<string, string | undefined>,
  ): Promise<T> {
    const startedAt = this.now();
    try {
      return await work();
    } finally {
      this.duration(name, this.now() - startedAt, labels);
    }
  }

  /** A route navigation began (the router left `idle`). */
  navigationStarted(): void {
    this.navigationStartedAt = this.now();
    this.playerReported = false;
  }

  /** The navigation finished: records how long it took, by route TEMPLATE. */
  navigationFinished(pathname: string): void {
    if (this.navigationStartedAt === null) return;
    const ms = this.now() - this.navigationStartedAt;
    this.duration('frontend_route_change_duration_ms', ms, {
      route: routeTemplate(pathname),
    });
  }

  /**
   * The exam player showed its first paper. Measured from the start of the navigation that led to
   * the player (a direct page load counts from the navigation start of the document).
   */
  examPlayerReady(): void {
    if (this.playerReported) return;
    this.playerReported = true;
    const from = this.navigationStartedAt ?? 0;
    this.duration('frontend_exam_operation_duration_ms', Math.max(0, this.now() - from), {
      operation: 'player_init',
    });
  }

  /** Sends what is aggregated. Called by the timer and when the page is hidden. */
  flush(): void {
    const url = this.options.url;
    if (!url || this.aggregator.isEmpty) return;
    try {
      for (const body of toRequestBodies(this.aggregator.drain())) {
        try {
          this.send(url, body);
        } catch {
          // A sample that cannot be sent is dropped.
        }
      }
    } catch {
      // Ignored.
    }
  }

  /** A JavaScript error or unhandled rejection: counted by kind only, never its message. */
  errorCaught(kind: 'error' | 'unhandledrejection'): void {
    this.count('frontend_js_error_total', { operation: kind });
  }

  /** Page-load and web-vital timings from the Performance APIs, when the browser has them. */
  observePerformance(target: Window = window): () => void {
    const stops: (() => void)[] = [];
    if (!this.enabled) return () => undefined;
    const perf = target.performance;
    const reportNavigation = () => {
      try {
        const [entry] = perf.getEntriesByType('navigation') as PerformanceNavigationTiming[];
        if (!entry || entry.loadEventEnd <= 0) return;
        const route = routeTemplate(target.location.pathname);
        this.duration('frontend_page_load_duration_ms', entry.loadEventEnd, { route });
        this.duration('frontend_web_vital_ms', entry.responseStart, {
          operation: 'ttfb',
        });
      } catch {
        // Unsupported: nothing to report.
      }
    };
    if (target.document.readyState === 'complete') {
      setTimeout(reportNavigation, 0);
    } else {
      const onLoad = () => {
        setTimeout(reportNavigation, 0);
      };
      target.addEventListener('load', onLoad, { once: true });
      stops.push(() => {
        target.removeEventListener('load', onLoad);
      });
    }
    if (typeof PerformanceObserver !== 'undefined') {
      for (const [type, operation] of [
        ['paint', 'fcp'],
        ['largest-contentful-paint', 'lcp'],
      ] as const) {
        try {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (type === 'paint' && entry.name !== 'first-contentful-paint') continue;
              this.duration('frontend_web_vital_ms', entry.startTime, { operation });
            }
          });
          observer.observe({ type, buffered: true });
          stops.push(() => {
            observer.disconnect();
          });
        } catch {
          // This browser does not know the entry type.
        }
      }
    }
    return () => {
      for (const stop of stops) stop();
    };
  }

  /** Counts JavaScript errors and unhandled rejections (by kind only). */
  observeErrors(target: Window = window): () => void {
    const onError = () => {
      this.errorCaught('error');
    };
    const onRejection = () => {
      this.errorCaught('unhandledrejection');
    };
    target.addEventListener('error', onError);
    target.addEventListener('unhandledrejection', onRejection);
    return () => {
      target.removeEventListener('error', onError);
      target.removeEventListener('unhandledrejection', onRejection);
    };
  }
}

/** Whether telemetry is on: not in tests, off by `VITE_TELEMETRY_ENABLED=false`, opt-in in dev. */
export function telemetryEnabled(
  mode: string,
  isDevelopment: boolean,
  flag: string | undefined,
): boolean {
  if (mode === 'test') return false;
  const value = flag?.trim().toLowerCase();
  if (value === 'false' || value === '0' || value === 'off') return false;
  if (isDevelopment) return value === 'true' || value === '1' || value === 'on';
  return true;
}

export { routeTemplate, safeLabelValue, sampleRatioFrom, TraceContexts };
