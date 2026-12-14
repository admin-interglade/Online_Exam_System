/**
 * Telemetry bootstrap (docs/apm-tracing-metrics-api.md). `server.ts` imports this file first, so
 * the tracer provider exists before any request or worker runs. It reads the OTEL_* variables
 * straight from the environment (the validated configuration is not loaded yet); the same
 * variables are validated in config/env.schema.ts, so a typo still fails at startup.
 *
 * With OTEL_ENABLED unset or false nothing is loaded: no SDK, no exporter, no overhead beyond the
 * no-op API calls in the application code.
 */
/* eslint-disable no-restricted-properties -- bootstrap: runs before the configuration is loaded */
import { initErrorTrackingFromEnv } from './error-tracking/init.js';
import type { TracingHandle } from './observability/tracing-sdk.js';

// Error tracking starts first so a failure while the rest of the app loads is reported too. It is
// a no-op without SENTRY_DSN and can never stop the application from starting.
initErrorTrackingFromEnv();

const enabled = /^(1|true|yes|on)$/i.test(process.env.OTEL_ENABLED ?? '');

export let tracing: TracingHandle | undefined;

if (enabled) {
  const environment = process.env.APP_ENV ?? 'local';
  const deployed = environment === 'staging' || environment === 'production';
  const ratioText = process.env.OTEL_TRACES_SAMPLER_RATIO;
  const ratio = ratioText === undefined || ratioText === '' ? NaN : Number(ratioText);
  const { startTracing } = await import('./observability/tracing-sdk.js');
  tracing = startTracing({
    serviceName: process.env.OTEL_SERVICE_NAME || 'oes-api',
    environment,
    version: process.env.npm_package_version ?? '0.0.0',
    endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? null,
    sampleRatio: Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : deployed ? 0.1 : 1,
  });
}
