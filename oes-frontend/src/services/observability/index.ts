import { env } from '@/app/configuration/env';

import {
  FrontendMonitoring,
  sampleRatioFrom,
  telemetryEnabled,
  TraceContexts,
} from './frontend-monitoring';

const enabled =
  typeof window !== 'undefined' &&
  telemetryEnabled(import.meta.env.MODE, env.isDevelopment, import.meta.env.VITE_TELEMETRY_ENABLED);

/** The app-wide monitor: collects nothing in tests, and ships nothing when disabled. */
export const monitoring = new FrontendMonitoring({
  url: enabled ? `${env.apiBaseUrl}/client-telemetry` : null,
});

const ratio = sampleRatioFrom(import.meta.env.VITE_TRACE_SAMPLE_RATIO);

/** Trace contexts per business operation (same key as the OES-115 correlation id). */
export const traces = new TraceContexts(() => ratio);

/** Trace headers are attached unless telemetry is switched off (sampling then decides). */
export const tracingEnabled =
  typeof window !== 'undefined' &&
  import.meta.env.MODE !== 'test' &&
  import.meta.env.VITE_TELEMETRY_ENABLED?.trim().toLowerCase() !== 'false';

let started = false;

/** Starts collecting and shipping. Safe to call twice; does nothing when disabled. */
export function startMonitoring(): void {
  if (started || !monitoring.enabled || typeof window === 'undefined') return;
  started = true;
  monitoring.observePerformance(window);
  monitoring.observeErrors(window);
  monitoring.start();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') monitoring.flush();
  });
  window.addEventListener('pagehide', () => {
    monitoring.flush();
  });
}

export { type MetricName } from './performance-metrics';
export { watchRouter } from './router-monitoring';
export { TRACEPARENT_HEADER } from './tracing';
