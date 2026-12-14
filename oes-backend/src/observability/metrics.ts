/**
 * Metrics contract. The foundation ships a no-op recorder. Request latency and status are
 * already in the structured `request completed` log lines (`responseTime`, `res.statusCode`),
 * which the log platform can aggregate. When a metrics backend is approved (Prometheus or
 * OpenTelemetry), implement this interface. Callers don't change.
 *
 * Naming: `oes_<area>_<measure>_<unit>`, e.g. `oes_http_request_duration_seconds`,
 * `oes_db_pool_waiting_clients`, `oes_integration_request_total{provider,outcome}`.
 * Labels must be low-cardinality: never user IDs, emails or raw URLs.
 */
export type MetricLabels = Readonly<Record<string, string>>;

export interface MetricsRecorder {
  increment(name: string, labels?: MetricLabels, value?: number): void;
  observe(name: string, value: number, labels?: MetricLabels): void;
  gauge(name: string, value: number, labels?: MetricLabels): void;
  /** Computes gauges when the endpoint is scraped (pool size, active sessions). Optional. */
  addCollector?(collector: () => void | Promise<void>): void;
}

export class NoopMetricsRecorder implements MetricsRecorder {
  increment(): void {
    /* intentionally empty */
  }
  observe(): void {
    /* intentionally empty */
  }
  gauge(): void {
    /* intentionally empty */
  }
}

// --- process-wide access (docs/apm-tracing-metrics-api.md) --------------------------------------

let current: MetricsRecorder = new NoopMetricsRecorder();

/** The recorder services use, like `getLogger()`. `buildApp` installs the one it was given. */
export function getMetrics(): MetricsRecorder {
  return current;
}

export function setMetrics(recorder: MetricsRecorder): void {
  current = recorder;
}

/**
 * Records one counter and, when `durationMs` is given, one histogram, never throwing. The usual
 * way to instrument an operation: `recordOperation(counter, labels, histogram, startedAt)`.
 */
export function recordOperation(
  counter: string,
  labels: MetricLabels,
  histogram?: string,
  startedAt?: number,
): void {
  try {
    current.increment(counter, labels);
    if (histogram && startedAt !== undefined) {
      current.observe(histogram, performance.now() - startedAt);
    }
  } catch {
    // Never interrupts the operation.
  }
}

/** `now()` for `recordOperation`: a monotonic millisecond clock. */
export const startTimer = (): number => performance.now();
