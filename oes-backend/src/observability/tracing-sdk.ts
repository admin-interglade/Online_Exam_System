import { context, diag, DiagLogLevel, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  SimpleSpanProcessor,
  type SpanExporter,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';

import { M } from './metric-names.js';
import { getMetrics } from './metrics.js';
import { setTracingActive } from './tracing.js';

export interface TracingSettings {
  readonly serviceName: string;
  readonly environment: string;
  readonly version: string;
  /** OTLP/HTTP traces endpoint of the Collector or APM (e.g. http://collector:4318). */
  readonly endpoint: string | null;
  /** Share of root traces kept; a request that continues a sampled parent is always kept. */
  readonly sampleRatio: number;
  /**
   * Tests and the load test: a given exporter replaces OTLP. It records synchronously (one export
   * per span) unless `batch` is set, which batches exactly as the OTLP exporter does.
   */
  readonly exporter?: SpanExporter;
  readonly batch?: boolean;
}

export interface TracingHandle {
  /** Flushes pending spans and unregisters the SDK. Never throws. */
  shutdown(): Promise<void>;
}

/**
 * Registers the OpenTelemetry SDK: W3C Trace Context propagation, AsyncLocalStorage context, a
 * parent-based ratio sampler and a batching OTLP/HTTP exporter. Exporter failures never reach a
 * request: they are counted in `oes_telemetry_export_failures_total` and the batch is dropped.
 *
 * Auto-instrumentation packages are deliberately not used: in an ES-module application they need
 * a loader hook, and the spans that matter here (HTTP server, database, queue, worker, provider
 * calls) are created explicitly, with attributes from the allow-list (span-attributes.ts).
 */
export function startTracing(settings: TracingSettings): TracingHandle {
  diag.setLogger(
    {
      error: () => {
        getMetrics().increment(M.telemetryExportFailures, { signal: 'traces' });
      },
      warn: () => undefined,
      info: () => undefined,
      debug: () => undefined,
      verbose: () => undefined,
    },
    DiagLogLevel.ERROR,
  );

  const resource = resourceFromAttributes({
    'service.name': settings.serviceName,
    'service.version': settings.version,
    'deployment.environment.name': settings.environment,
  });
  const exporter =
    settings.exporter ??
    new OTLPTraceExporter({
      url: `${(settings.endpoint ?? 'http://localhost:4318').replace(/\/+$/, '')}/v1/traces`,
      timeoutMillis: 5_000,
    });
  const processor =
    settings.exporter && !settings.batch
      ? new SimpleSpanProcessor(exporter)
      : new BatchSpanProcessor(exporter, {
          maxQueueSize: 2_048,
          maxExportBatchSize: 512,
          scheduledDelayMillis: 5_000,
          exportTimeoutMillis: 10_000,
        });
  const provider = new NodeTracerProvider({
    resource,
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(settings.sampleRatio) }),
    spanProcessors: [processor],
  });
  provider.register({
    contextManager: new AsyncLocalStorageContextManager().enable(),
    propagator: new W3CTraceContextPropagator(),
  });
  setTracingActive(true);

  return {
    async shutdown() {
      try {
        await provider.shutdown();
      } catch {
        // Shutting down telemetry never blocks the process from exiting.
      } finally {
        setTracingActive(false);
        trace.disable();
        propagation.disable();
        context.disable();
        diag.disable();
      }
    },
  };
}
