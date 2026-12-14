/**
 * Error tracking overhead test (docs/error-tracking-performance.md). Measures what the error
 * tracker costs an exam-time request, and proves that a dead tracker never fails one. The same
 * real middleware as the observability load test (correlation, metrics, request logger, context,
 * the error logger that reports 5xx, the error handler) and the real instrumented service wrapper
 * (breadcrumbs per operation) in a small Express app hit by 1,000 concurrent keep-alive
 * connections from separate client processes. Six runs, same load:
 *
 *   off                  tracker disabled: the floor
 *   idle                 tracker on, no errors (breadcrumbs only)
 *   errors-5pct          1 request in 20 fails with a 500 and is reported
 *   storm-off            every request fails with a 500, tracker disabled: the floor of a storm
 *   error-storm          every request fails with a 500 and the tracker reports (rate limited)
 *   transport-failing    storm, and the transport rejects every send
 *   transport-hanging    storm, and the transport never answers
 *
 * No database, no network beyond the local pipe/socket, and .env is not read.
 *
 *   npx tsx scripts/error-tracking-load-test.ts
 *   REQUESTS=40000 CONCURRENCY=1000 CLIENTS=4 npx tsx scripts/error-tracking-load-test.ts
 */
import { fork } from 'node:child_process';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as Sentry from '@sentry/node';
import express from 'express';

import type { AppDependencies } from '../src/app.js';
import { AppError } from '../src/common/errors/app-error.js';
import { loadConfig } from '../src/config/index.js';
import { ErrorTracker, setErrorTracker } from '../src/error-tracking/error-tracker.js';
import { correlationMiddleware } from '../src/middleware/correlation.middleware.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { errorLoggerMiddleware } from '../src/middleware/error-logger.middleware.js';
import { requestContext } from '../src/middleware/request-context.js';
import { requestLoggerMiddleware } from '../src/middleware/request-logger.middleware.js';
import { instrumentService } from '../src/observability/instrument.js';
import { createLogger, safeStream, setRootLogger } from '../src/observability/logger.js';
import { M } from '../src/observability/metric-names.js';
import {
  type MetricLabels,
  type MetricsRecorder,
  setMetrics,
} from '../src/observability/metrics.js';
import { setLogFields } from '../src/observability/request-context.js';

interface ClientReport {
  readonly latencies: number[];
  readonly failed: number;
  readonly serverErrors: number;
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
  let serverErrors = 0;
  let sent = 0;
  const note = (cause: string) => causes.set(cause, (causes.get(cause) ?? 0) + 1);

  const one = () =>
    new Promise<void>((resolve) => {
      const started = performance.now();
      const body = JSON.stringify({ clientAnswerVersion: 3 });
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
            'x-load-id': String(id),
            'x-correlation-id': `cor_loadtest${String(id % 1000).padStart(6, '0')}`,
          },
        },
        (response) => {
          response.resume();
          response.on('end', () => {
            // A 500 is an answer the test asked for; any other status or a dropped socket is a failure.
            if (response.statusCode === 500) serverErrors += 1;
            else if (response.statusCode !== 200) {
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
    await new Promise((resolve) => setTimeout(resolve, Math.floor(index / 25) * 30));
    while (sent < requests) {
      sent += 1;
      await one();
    }
  };
  await Promise.all(Array.from({ length: concurrency }, (_, index) => worker(index)));
  agent.destroy();
  const report: ClientReport = { latencies, failed, serverErrors, causes: [...causes] };
  process.send?.(report, undefined, undefined, () => process.exit(0));
}

// --- the server under test (main process) --------------------------------------------------------

const REQUESTS = Number(process.env.REQUESTS ?? 20_000);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 1_000);
const CLIENTS = Number(process.env.CLIENTS ?? 4);

type Mode =
  | 'off'
  | 'idle'
  | 'errors-5pct'
  | 'storm-off'
  | 'error-storm'
  | 'transport-failing'
  | 'transport-hanging';

interface RunResult {
  readonly name: string;
  readonly requests: number;
  readonly failed: number;
  readonly serverErrors: number;
  readonly sent: number;
  readonly dropped: number;
  readonly rps: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly cpuUs: number;
}

/** Counts what the tracker reports, without a Prometheus registry in the way. */
class CountingMetrics implements MetricsRecorder {
  sent = 0;
  dropped = 0;
  increment(name: string, _labels?: MetricLabels, value = 1): void {
    if (name === M.errorTrackingEvents) this.sent += value;
    if (name === M.errorTrackingDropped) this.dropped += value;
  }
  observe(): void {}
  gauge(): void {}
}

/** What the answer-save service call does to the tracker: a breadcrumb on success or failure. */
const service = instrumentService(
  {
    saveAnswer: (fail: boolean) =>
      fail ? Promise.reject(new Error('answer store failed')) : Promise.resolve({ saved: true }),
  },
  { saveAnswer: { span: 'exam.answer.save' } },
);

async function run(
  mode: Mode,
  logger: ReturnType<typeof createLogger>,
  config: ReturnType<typeof loadConfig>,
): Promise<RunResult> {
  setRootLogger(logger);
  const metrics = new CountingMetrics();
  setMetrics(metrics);
  await Sentry.close(500);
  if (mode === 'off' || mode === 'storm-off') {
    setErrorTracker(undefined);
  } else {
    setErrorTracker(
      new ErrorTracker({
        dsn: 'https://publickey@sentry.invalid/1',
        environment: 'load-test',
        version: '0.0.0',
        service: 'api',
        transport: (options) =>
          Sentry.createTransport(options, () =>
            mode === 'transport-failing'
              ? Promise.reject(new Error('sentry unreachable'))
              : mode === 'transport-hanging'
                ? new Promise(() => undefined)
                : Promise.resolve({ statusCode: 200 }),
          ),
      }),
    );
  }
  const failEvery = mode === 'errors-5pct' ? 20 : mode === 'idle' || mode === 'off' ? 0 : 1;

  const deps = { logger, config } as unknown as AppDependencies;
  const app = express();
  app.use(correlationMiddleware(deps));
  app.use(requestLoggerMiddleware());
  app.use(express.json());
  app.use(requestContext);
  app.put(
    '/api/v1/student/exam-attempts/:attemptId/answers/:questionId',
    async (request, response, next) => {
      request.routeTemplate = '/api/v1/student/exam-attempts/:attemptId/answers/:questionId';
      setLogFields({ attemptId: request.params.attemptId, operation: 'exam.answer.save' });
      const id = Number(request.headers['x-load-id']);
      const fail = failEvery > 0 && id % failEvery === 0;
      try {
        await service.saveAnswer(fail);
        response.json({ data: { saved: true } });
      } catch (error: unknown) {
        // An unexpected failure: it is not an AppError, so the handler answers 500 and reports it.
        next(error instanceof AppError ? error : error);
      }
    },
  );
  app.use(errorLoggerMiddleware);
  app.use(errorHandler);

  const server = http.createServer(app);
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  const socketPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\oes-et-load-${String(process.pid)}-${mode}`
      : join(tmpdir(), `oes-et-load-${String(process.pid)}-${mode}.sock`);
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

  const latencies = reports.flatMap((report) => report.latencies).sort((a, b) => a - b);
  const causes = new Map<string, number>();
  for (const report of reports) {
    for (const [cause, count] of report.causes) causes.set(cause, (causes.get(cause) ?? 0) + count);
  }
  if (causes.size > 0)
    process.stderr.write(`${mode}: failures by cause ${JSON.stringify([...causes])}\n`);
  const at = (q: number) =>
    latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] ?? 0;
  return {
    name: mode,
    requests: latencies.length,
    failed: reports.reduce((sum, report) => sum + report.failed, 0),
    serverErrors: reports.reduce((sum, report) => sum + report.serverErrors, 0),
    sent: metrics.sent,
    dropped: metrics.dropped,
    rps: latencies.length / seconds,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    cpuUs: (cpu.user + cpu.system) / Math.max(1, latencies.length),
  };
}

async function main() {
  // The SDK's flush timers are unref'd, so a transport that never answers would let Node exit
  // in the middle of the final close(): keep the loop alive until the test is done.
  const keepAlive = setInterval(() => undefined, 1_000);
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: 'postgres://oes:oes@127.0.0.1:1/oes',
    COOKIE_SECRET: 'x'.repeat(48),
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    LOG_LEVEL: 'info',
  });
  const logger = createLogger(config, safeStream({ write() {} }));
  const modes: Mode[] = [
    'off',
    'idle',
    'errors-5pct',
    'storm-off',
    'error-storm',
    'transport-failing',
    'transport-hanging',
  ];
  const only = process.env.ONLY?.split(',');
  const results: RunResult[] = [];
  for (const mode of modes.filter((name) => !only || only.includes(name))) {
    results.push(await run(mode, logger, config));
  }
  await Sentry.close(500);
  clearInterval(keepAlive);

  process.stdout.write(
    `\nError tracking load test: ${String(REQUESTS)} requests, ${String(CONCURRENCY)} concurrent connections from ${String(CLIENTS)} client processes, node ${process.version}\n\n`,
  );
  process.stdout.write(
    'run                  req/s    p50 ms   p95 ms   p99 ms   5xx   failed   reported   dropped   cpu us/req\n',
  );
  for (const r of results) {
    process.stdout.write(
      `${r.name.padEnd(18)} ${r.rps.toFixed(0).padStart(7)} ${r.p50.toFixed(1).padStart(9)} ${r.p95.toFixed(1).padStart(8)} ${r.p99.toFixed(1).padStart(8)} ${String(r.serverErrors).padStart(6)} ${String(r.failed).padStart(8)} ${String(r.sent).padStart(10)} ${String(r.dropped).padStart(9)} ${r.cpuUs.toFixed(0).padStart(12)}\n`,
    );
  }
  const base = results[0];
  if (base) {
    process.stdout.write('\nvs off:\n');
    for (const r of results.slice(1)) {
      process.stdout.write(
        `  ${r.name.padEnd(18)} p50 ${(r.p50 - base.p50).toFixed(2)} ms, p95 ${(r.p95 - base.p95).toFixed(2)} ms, throughput ${((r.rps / base.rps) * 100).toFixed(0)}% of off, cpu +${(r.cpuUs - base.cpuUs).toFixed(0)} us/request\n`,
      );
    }
  }
  if (results.some((r) => r.failed > 0)) {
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
