/**
 * Observability overhead test (docs/apm-performance.md). Measures what Prometheus metrics and
 * OpenTelemetry tracing cost an exam-time request: the real correlation, metrics, request-logger
 * and context middleware, the real logger and the real instrumented service wrapper, in a small
 * Express app hit by 1,000 concurrent keep-alive connections from separate client processes.
 * Each request does what an answer save does to telemetry: the request metrics and span, one
 * service span with its counter and histogram, and the structured log lines. Five runs, same load:
 *
 *   off                telemetry disabled (no-op recorder, no tracer): the floor
 *   metrics            Prometheus recorder, tracing off
 *   metrics+tracing    + OpenTelemetry, every request sampled (ratio 1), spans batched and dropped
 *   metrics+tracing10  + OpenTelemetry at the production ratio (0.1)
 *   exporter-failing   tracing with an exporter that fails every batch (requests must still succeed)
 *
 * It uses no database and no network beyond the local pipe/socket, and does not read .env.
 *
 *   npx tsx scripts/observability-load-test.ts
 *   REQUESTS=40000 CONCURRENCY=1000 CLIENTS=4 npx tsx scripts/observability-load-test.ts
 */
import { fork } from 'node:child_process';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ExportResultCode } from '@opentelemetry/core';
import type { SpanExporter } from '@opentelemetry/sdk-trace-base';
import express from 'express';

import type { AppDependencies } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';
import { correlationMiddleware } from '../src/middleware/correlation.middleware.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { errorLoggerMiddleware } from '../src/middleware/error-logger.middleware.js';
import { metricsMiddleware } from '../src/middleware/metrics.middleware.js';
import { requestContext } from '../src/middleware/request-context.js';
import { requestLoggerMiddleware } from '../src/middleware/request-logger.middleware.js';
import { instrumentService } from '../src/observability/instrument.js';
import { createLogger, logEvent, safeStream, setRootLogger } from '../src/observability/logger.js';
import { M } from '../src/observability/metric-names.js';
import { getMetrics, NoopMetricsRecorder, setMetrics } from '../src/observability/metrics.js';
import { PrometheusMetricsRecorder } from '../src/observability/prometheus-metrics.js';
import { setLogFields } from '../src/observability/request-context.js';
import { startTracing, type TracingHandle } from '../src/observability/tracing-sdk.js';

interface ClientReport {
  readonly latencies: number[];
  readonly failed: number;
  readonly causes: [string, number][];
}

// --- load generator (child process) --------------------------------------------------------------

async function clientMain(
  socketPath: string,
  requests: number,
  concurrency: number,
  offset: number,
) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
  const latencies: number[] = [];
  const causes = new Map<string, number>();
  let failed = 0;
  let sent = 0;
  const note = (cause: string) => causes.set(cause, (causes.get(cause) ?? 0) + 1);

  const one = () =>
    new Promise<void>((resolve) => {
      const started = performance.now();
      const body = JSON.stringify({ answer: 'B', clientAnswerVersion: 3 });
      const id = offset + sent;
      const request = http.request(
        {
          socketPath,
          method: 'PUT',
          path: `/api/v1/student/exam-attempts/att-${String(id % 1000)}/answers/q-${String(id % 40)}`,
          agent,
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            'x-correlation-id': `cor_loadtest${String(id % 1000).padStart(6, '0')}`,
          },
        },
        (response) => {
          response.resume();
          response.on('end', () => {
            if (response.statusCode !== 200) {
              failed += 1;
              note(`status ${String(response.statusCode)}`);
            }
            latencies.push(performance.now() - started);
            resolve();
          });
        },
      );
      request.on('error', (error: NodeJS.ErrnoException) => {
        failed += 1;
        note(error.code ?? error.message);
        resolve();
      });
      request.end(body);
    });

  const worker = async (index: number) => {
    // Connections open in waves, as browsers arriving over a minute would, not in one burst.
    await new Promise((resolve) => setTimeout(resolve, Math.floor(index / 25) * 30));
    while (sent < requests) {
      sent += 1;
      await one();
    }
  };
  await Promise.all(Array.from({ length: concurrency }, (_, index) => worker(index)));
  agent.destroy();
  const report: ClientReport = { latencies, failed, causes: [...causes] };
  process.send?.(report, undefined, undefined, () => process.exit(0));
}

// --- the server under test (main process) --------------------------------------------------------

const REQUESTS = Number(process.env.REQUESTS ?? 20_000);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 1_000);
const CLIENTS = Number(process.env.CLIENTS ?? 4);

interface RunResult {
  readonly name: string;
  readonly requests: number;
  readonly failed: number;
  readonly rps: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly rssMb: number;
  /** CPU time the server process spent per request (user + system): robust against a noisy machine. */
  readonly cpuUs: number;
}

type Mode = 'off' | 'metrics' | 'tracing' | 'tracing10' | 'tracing0' | 'exporter-failing';

/** What the answer-save service call does to telemetry: a span, a counter and a histogram. */
const service = instrumentService(
  { saveAnswer: () => Promise.resolve({ saved: true }) },
  {
    saveAnswer: {
      span: 'exam.answer.save',
      duration: M.examAnswerSaveDuration,
      after: () => getMetrics().increment(M.examAnswerSave, { result: 'success' }),
    },
  },
);

async function run(
  name: string,
  mode: Mode,
  logger: ReturnType<typeof createLogger>,
  config: ReturnType<typeof loadConfig>,
): Promise<RunResult> {
  setRootLogger(logger);
  const metrics =
    mode === 'off'
      ? new NoopMetricsRecorder()
      : new PrometheusMetricsRecorder({
          service: 'oes-api',
          environment: 'load-test',
          defaultMetrics: false,
        });
  setMetrics(metrics);

  let tracing: TracingHandle | undefined;
  if (
    mode === 'tracing' ||
    mode === 'tracing10' ||
    mode === 'tracing0' ||
    mode === 'exporter-failing'
  ) {
    const exporter: SpanExporter = {
      export: (_spans, done) =>
        done({
          code: mode === 'exporter-failing' ? ExportResultCode.FAILED : ExportResultCode.SUCCESS,
        }),
      shutdown: () => Promise.resolve(),
    };
    tracing = startTracing({
      serviceName: 'oes-api',
      environment: 'load-test',
      version: '0.0.0',
      endpoint: null,
      sampleRatio: mode === 'tracing10' ? 0.1 : mode === 'tracing0' ? 0 : 1,
      exporter,
      batch: true,
    });
  }

  const deps = { logger, config } as unknown as AppDependencies;
  const app = express();
  app.use(correlationMiddleware(deps));
  if (mode !== 'off') app.use(metricsMiddleware(deps));
  app.use(requestLoggerMiddleware());
  app.use(express.json());
  app.use(requestContext);
  app.put(
    '/api/v1/student/exam-attempts/:attemptId/answers/:questionId',
    async (request, response) => {
      request.routeTemplate = '/api/v1/student/exam-attempts/:attemptId/answers/:questionId';
      setLogFields({ attemptId: request.params.attemptId });
      if (mode !== 'off') await service.saveAnswer();
      logEvent('exam.answer.save', 'Answer saved', { questionId: request.params.questionId });
      response.json({ data: { saved: true } });
    },
  );
  app.use(errorLoggerMiddleware);
  app.use(errorHandler);

  const server = http.createServer(app);
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  // A Unix socket (a named pipe on Windows): loopback TCP on Windows refuses a few hundred
  // simultaneous connects, which would measure the OS, not the telemetry.
  const socketPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\oes-obs-load-${String(process.pid)}-${name}`
      : join(tmpdir(), `oes-obs-load-${String(process.pid)}-${name}.sock`);
  await new Promise<void>((resolve) => server.listen(socketPath, 4_096, resolve));

  const perClient = Math.ceil(REQUESTS / CLIENTS);
  const perClientConnections = Math.ceil(CONCURRENCY / CLIENTS);
  const cpuBefore = process.cpuUsage();
  const startedAt = performance.now();
  const reports = await Promise.all(
    Array.from(
      { length: CLIENTS },
      (_, index) =>
        new Promise<ClientReport>((resolve, reject) => {
          const child = fork(
            fileURLToPath(import.meta.url),
            [
              'client',
              socketPath,
              String(perClient),
              String(perClientConnections),
              String(index * perClient),
            ],
            { execArgv: process.execArgv },
          );
          child.once('message', (message) => resolve(message as ClientReport));
          child.once('error', reject);
        }),
    ),
  );
  const seconds = (performance.now() - startedAt) / 1000;
  const cpu = process.cpuUsage(cpuBefore);
  await new Promise((resolve) => server.close(resolve));
  const rssMb = process.memoryUsage().rss / 1_048_576;
  await tracing?.shutdown();

  const latencies = reports.flatMap((report) => report.latencies).sort((a, b) => a - b);
  const failed = reports.reduce((sum, report) => sum + report.failed, 0);
  const causes = new Map<string, number>();
  for (const report of reports) {
    for (const [cause, count] of report.causes) causes.set(cause, (causes.get(cause) ?? 0) + count);
  }
  if (causes.size > 0) {
    process.stderr.write(`${name}: failures by cause ${JSON.stringify([...causes])}\n`);
  }
  const at = (q: number) =>
    latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] ?? 0;
  return {
    name,
    requests: latencies.length,
    failed,
    rps: latencies.length / seconds,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    rssMb,
    cpuUs: (cpu.user + cpu.system) / Math.max(1, latencies.length),
  };
}

async function main() {
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: 'postgres://oes:oes@127.0.0.1:1/oes',
    COOKIE_SECRET: 'x'.repeat(48),
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    LOG_LEVEL: 'info',
  });
  // INFO to a discarded sink: every run pays the same logging cost, so the difference between
  // runs is the telemetry.
  const logger = createLogger(config, safeStream({ write() {} }));
  const results: RunResult[] = [];
  const modes: [string, Mode][] = [
    ['off', 'off'],
    ['metrics', 'metrics'],
    ['metrics+tracing', 'tracing'],
    ['metrics+tracing10', 'tracing10'],
    ['metrics+tracing0', 'tracing0'],
    ['exporter-failing', 'exporter-failing'],
  ];
  const only = process.env.ONLY?.split(',');
  const selected = only ? modes.filter(([name]) => only.includes(name)) : modes;
  for (const [name, mode] of selected) results.push(await run(name, mode, logger, config));

  const base = results[0];
  process.stdout.write(
    `\nObservability load test: ${String(REQUESTS)} requests, ${String(CONCURRENCY)} concurrent connections from ${String(CLIENTS)} client processes, node ${process.version}\n\n`,
  );
  process.stdout.write(
    'run                 req/s    p50 ms   p95 ms   p99 ms   failed   rss MB  cpu us/req\n',
  );
  for (const result of results) {
    process.stdout.write(
      `${result.name.padEnd(18)} ${result.rps.toFixed(0).padStart(6)} ${result.p50.toFixed(1).padStart(9)} ${result.p95.toFixed(1).padStart(8)} ${result.p99.toFixed(1).padStart(8)} ${String(result.failed).padStart(8)} ${result.rssMb.toFixed(0).padStart(8)} ${result.cpuUs.toFixed(0).padStart(10)}\n`,
    );
  }
  if (base) {
    process.stdout.write('\nvs off:\n');
    for (const result of results.slice(1)) {
      process.stdout.write(
        `  ${result.name.padEnd(18)} p50 ${(result.p50 - base.p50).toFixed(2)} ms, p95 ${(result.p95 - base.p95).toFixed(2)} ms, throughput ${((result.rps / base.rps) * 100).toFixed(0)}% of off, cpu +${(result.cpuUs - base.cpuUs).toFixed(0)} us/request\n`,
      );
    }
  }
  if (results.some((entry) => entry.failed > 0)) {
    process.stderr.write('\nSome requests failed: see the causes above.\n');
    process.exitCode = 1;
  }
}

if (process.argv[2] === 'client') {
  const [, , , socketPath = '', requests, concurrency, offset] = process.argv;
  await clientMain(socketPath, Number(requests), Number(concurrency), Number(offset));
} else {
  await main();
}
