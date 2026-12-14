/**
 * Cost of the telemetry primitives in a tight loop, no network (docs/apm-performance.md). The load
 * test (`observability-load-test.ts`) shows the end-to-end effect but is noisy on a shared machine;
 * this one isolates what one request's telemetry costs in CPU, by repeating each piece 100,000
 * times in a single process and reporting microseconds per iteration.
 *
 *   npx tsx scripts/observability-microbench.ts
 */
import { ExportResultCode } from '@opentelemetry/core';
import type { SpanExporter } from '@opentelemetry/sdk-trace-base';

import { M } from '../src/observability/metric-names.js';
import { PrometheusMetricsRecorder } from '../src/observability/prometheus-metrics.js';
import { injectTraceContext, withSpan } from '../src/observability/tracing.js';
import { startTracing } from '../src/observability/tracing-sdk.js';

const N = Number(process.env.ITERATIONS ?? 100_000);

async function measure(name: string, work: () => unknown): Promise<void> {
  for (let i = 0; i < 2_000; i += 1) await work(); // warm up the JIT
  const cpu = process.cpuUsage();
  const wall = performance.now();
  for (let i = 0; i < N; i += 1) await work();
  const used = process.cpuUsage(cpu);
  const micros = (used.user + used.system) / N;
  const wallMicros = ((performance.now() - wall) * 1_000) / N;
  process.stdout.write(
    `${name.padEnd(46)} ${micros.toFixed(2).padStart(8)} us cpu  ${wallMicros.toFixed(2).padStart(8)} us wall\n`,
  );
}

const metrics = new PrometheusMetricsRecorder({
  service: 'oes-api',
  environment: 'bench',
  defaultMetrics: false,
});

process.stdout.write(
  `Telemetry primitives, ${String(N)} iterations each, node ${process.version}\n\n`,
);

await measure('empty loop (baseline)', () => undefined);

await measure('metrics: http counter + histogram + gauge', () => {
  metrics.increment(M.httpRequests, {
    method: 'PUT',
    route: '/api/v1/x/:id/answers/:q',
    status: '200',
  });
  metrics.observe(M.httpDuration, 12.5, {
    method: 'PUT',
    route: '/api/v1/x/:id/answers/:q',
    status_class: '2xx',
  });
  metrics.gauge(M.httpActive, 3);
});

await measure('metrics: legacy queue name (alias fan-out)', () => {
  metrics.observe('oes_queue_processing_duration_seconds', 0.012, {
    queue: 'evaluation',
    type: 'job.available',
    outcome: 'acked',
  });
});

await measure('tracing off: withSpan (no-op tracer)', () =>
  withSpan('x', { operation: 'x' }, () => 1),
);

for (const [label, ratio] of [
  ['ratio 0 (never sampled)', 0],
  ['ratio 0.1 (production)', 0.1],
  ['ratio 1 (every request)', 1],
] as const) {
  const exporter: SpanExporter = {
    export: (_spans, done) => done({ code: ExportResultCode.SUCCESS }),
    shutdown: () => Promise.resolve(),
  };
  const handle = startTracing({
    serviceName: 'oes-api',
    environment: 'bench',
    version: '0.0.0',
    endpoint: null,
    sampleRatio: ratio,
    exporter,
    batch: true,
  });
  await measure(`tracing ${label}: withSpan`, () =>
    withSpan('exam.answer.save', { operation: 'exam.answer.save' }, () => 1),
  );
  await measure(`tracing ${label}: nested 2 spans + inject`, () =>
    withSpan('request', { operation: 'r' }, () =>
      withSpan('db select', { db_operation: 'select' }, () => {
        injectTraceContext();
      }),
    ),
  );
  await handle.shutdown();
}
