/**
 * Logging load test (docs/structured-logging-performance.md). Measures what structured logging
 * costs an exam-time request: the real correlation, request-logger, error-logger and context
 * middleware and the real logger (sanitizer included) in a small Express app, hit by 1,000
 * concurrent keep-alive connections from separate client processes (so the load generator does not
 * compete with the server for one event loop). Each request does what an answer save does to the
 * logger: one business event plus the request line. Four runs, same load:
 *
 *   silent        logger level `silent`  (the floor: middleware only, nothing written)
 *   info          LOG_LEVEL=info, asynchronous file sink (like stdout under a log shipper)
 *   debug         LOG_LEVEL=debug: two more lines per request
 *   failing-sink  INFO with a sink that throws on every write (requests must still succeed)
 *
 * It uses no database and no network beyond 127.0.0.1, and removes its temporary files. It does
 * not read .env.
 *
 *   npx tsx scripts/logging-load-test.ts
 *   REQUESTS=40000 CONCURRENCY=1000 CLIENTS=4 npx tsx scripts/logging-load-test.ts
 */
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';
import { pino } from 'pino';

import type { AppDependencies } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';
import { correlationMiddleware } from '../src/middleware/correlation.middleware.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { errorLoggerMiddleware } from '../src/middleware/error-logger.middleware.js';
import { requestContext } from '../src/middleware/request-context.js';
import { requestLoggerMiddleware } from '../src/middleware/request-logger.middleware.js';
import { createLogger, logEvent, safeStream, setRootLogger } from '../src/observability/logger.js';
import { setLogFields } from '../src/observability/request-context.js';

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
  readonly logBytes: number;
}

async function run(
  name: string,
  logger: ReturnType<typeof createLogger>,
  logFile: string | null,
): Promise<RunResult> {
  setRootLogger(logger);
  const deps = { logger } as unknown as AppDependencies;
  const app = express();
  app.use(correlationMiddleware(deps));
  app.use(requestLoggerMiddleware());
  app.use(express.json());
  app.use(requestContext);
  app.put('/api/v1/student/exam-attempts/:attemptId/answers/:questionId', (request, response) => {
    request.routeTemplate = '/api/v1/student/exam-attempts/:attemptId/answers/:questionId';
    setLogFields({ attemptId: request.params.attemptId });
    logEvent('exam.answer.save', 'Answer saved', { questionId: request.params.questionId });
    response.json({ data: { saved: true } });
  });
  app.use(errorLoggerMiddleware);
  app.use(errorHandler);

  const server = http.createServer(app);
  // Idle keep-alive connections must outlive the slowest client.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  // A Unix socket (a named pipe on Windows): loopback TCP on Windows refuses a few hundred
  // simultaneous connects (ECONNREFUSED), which would measure the OS, not the logger.
  const socketPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\oes-logging-load-${String(process.pid)}-${name}`
      : join(tmpdir(), `oes-logging-load-${String(process.pid)}-${name}.sock`);
  await new Promise<void>((resolve) => server.listen(socketPath, 4_096, resolve));

  const perClient = Math.ceil(REQUESTS / CLIENTS);
  const perClientConnections = Math.ceil(CONCURRENCY / CLIENTS);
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
  await new Promise((resolve) => server.close(resolve));
  logger.flush();
  await new Promise((resolve) => setTimeout(resolve, 300));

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
    logBytes: logFile ? statSync(logFile).size : 0,
  };
}

async function main() {
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: 'postgres://oes:oes@127.0.0.1:1/oes',
    COOKIE_SECRET: 'x'.repeat(48),
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  });
  const dir = mkdtempSync(join(tmpdir(), 'oes-logging-'));
  const results: RunResult[] = [];
  const level = (value: string) => ({
    ...config,
    logging: { ...config.logging, level: value as typeof config.logging.level },
  });
  try {
    results.push(
      await run('silent', createLogger(level('silent'), safeStream({ write() {} })), null),
    );
    for (const value of ['info', 'debug'] as const) {
      const file = join(dir, `${value}.log`);
      const destination = pino.destination({ dest: file, sync: false });
      results.push(await run(value, createLogger(level(value), destination), file));
      destination.end();
    }
    results.push(
      await run(
        'failing-sink',
        createLogger(
          level('info'),
          safeStream({
            write() {
              throw new Error('sink is down');
            },
          }),
        ),
        null,
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const base = results[0];
  process.stdout.write(
    `\nLogging load test: ${String(REQUESTS)} requests, ${String(CONCURRENCY)} concurrent connections from ${String(CLIENTS)} client processes, node ${process.version}\n\n`,
  );
  process.stdout.write('run           req/s    p50 ms   p95 ms   p99 ms   failed   log MB\n');
  for (const result of results) {
    process.stdout.write(
      `${result.name.padEnd(13)} ${result.rps.toFixed(0).padStart(6)} ${result.p50.toFixed(1).padStart(9)} ${result.p95.toFixed(1).padStart(8)} ${result.p99.toFixed(1).padStart(8)} ${String(result.failed).padStart(8)} ${(result.logBytes / 1_048_576).toFixed(1).padStart(8)}\n`,
    );
  }
  const info = results.find((entry) => entry.name === 'info');
  if (base && info) {
    process.stdout.write(
      `\nINFO vs silent: p50 ${(info.p50 - base.p50).toFixed(2)} ms, p95 ${(info.p95 - base.p95).toFixed(2)} ms, throughput ${((info.rps / base.rps) * 100).toFixed(0)}% of silent\n`,
    );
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
