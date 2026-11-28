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
