/**
 * Alerting load validation (docs/alerting-validation.md). Starts the real application against a
 * real PostgreSQL (a THROWAWAY database: TEST_DATABASE_URL) and hits it with up to 1,000 concurrent
 * keep-alive connections from separate client processes:
 *
 *   webhook     Alertmanager deliveries (bearer token, upsert by fingerprint): re-deliveries of
 *               50 firing alerts, so the work is the idempotent update path
 *   dashboard   GET /admin/operations/exam-dashboard (aggregates from PostgreSQL and the metrics)
 *   ping-idle   a stand-in for an exam request (GET /health/live), alone
 *   ping-storm  the same request while a webhook storm runs, to show alerting does not slow it down
 *
 * The server listens on a named pipe / Unix socket because loopback TCP on Windows refuses a few
 * hundred simultaneous connects, which would measure the OS. Nothing leaves this machine.
 *
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55439/oes_load npm run alerting:load-test
 *   REQUESTS=20000 CONCURRENCY=1000 CLIENTS=4 npm run alerting:load-test
 */
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sql } from 'kysely';
import { pino } from 'pino';

import { createDatabase } from '../src/database/client.js';
import { createMigrator } from '../src/database/migrator.js';
import { permissionsForRole } from '../src/modules/auth/index.js';
import { PrometheusMetricsRecorder } from '../src/observability/prometheus-metrics.js';
import { buildTestApp, testConfig } from '../tests/helpers/test-app.js';

const TOKEN = 'load-test-webhook-token-0123456789abcdef0123456789';
const DISTINCT_ALERTS = 50;

type Kind = 'webhook' | 'dashboard' | 'ping';

interface ClientReport {
  readonly latencies: number[];
  readonly failed: number;
  readonly causes: [string, number][];
}

// --- load generator (child process) --------------------------------------------------------------

function requestFor(
  kind: Kind,
  id: number,
): { method: string; path: string; body?: string; headers: Record<string, string> } {
  if (kind === 'webhook') {
    const n = id % DISTINCT_ALERTS;
    const body = JSON.stringify({
      version: '4',
      status: 'firing',
      receiver: 'oes-record',
      alerts: [
        {
          status: 'firing',
          fingerprint: `load-${String(n)}`,
          labels: {
            alertname: `LoadAlert${String(n)}`,
            severity: n % 10 === 0 ? 'P1' : 'P2',
            service: 'oes-api',
            environment: 'load',
            alert_key: 'queue_depth',
            queue: 'exam.evaluation',
          },
          annotations: {
            summary: `Load alert ${String(n)}`,
            description: 'Current value 6000 messages',
            runbook_url: 'https://runbooks.example.com/queue-backlog.md',
          },
          startsAt: new Date().toISOString(),
        },
      ],
    });
    return {
      method: 'POST',
      path: '/api/v1/operations/alertmanager-webhook',
      body,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${TOKEN}`,
        'content-length': String(Buffer.byteLength(body)),
      },
    };
  }
  if (kind === 'dashboard') {
    return {
      method: 'GET',
      path: '/api/v1/admin/operations/exam-dashboard?range=15m',
      headers: { 'x-test-user': 'portal' },
    };
  }
  return { method: 'GET', path: '/health/live', headers: {} };
}

async function clientMain(
  socketPath: string,
  kind: Kind,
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
      const spec = requestFor(kind, offset + sent);
      const request = http.request(
        { socketPath, method: spec.method, path: spec.path, agent, headers: spec.headers },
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
      request.end(spec.body);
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
  const report: ClientReport = { latencies, failed, causes: [...causes] };
  process.send?.(report, undefined, undefined, () => process.exit(0));
}

// --- the application under test (main process) -----------------------------------------------------

const REQUESTS = Number(process.env.REQUESTS ?? 10_000);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 1_000);
const CLIENTS = Number(process.env.CLIENTS ?? 4);

interface Phase {
  readonly kind: Kind;
  readonly requests: number;
  readonly concurrency: number;
}

interface PhaseResult {
  readonly kind: Kind;
  readonly requests: number;
  readonly failed: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly causes: [string, number][];
}

function runPhase(socketPath: string, phase: Phase, clients: number): Promise<ClientReport[]> {
  const perClient = Math.ceil(phase.requests / clients);
  const perConnections = Math.max(1, Math.ceil(phase.concurrency / clients));
  return Promise.all(
    Array.from(
      { length: clients },
      (_, index) =>
        new Promise<ClientReport>((resolve, reject) => {
          const child = fork(
            fileURLToPath(import.meta.url),
            [
              'client',
              socketPath,
              phase.kind,
              String(perClient),
              String(perConnections),
              String(index * perClient),
            ],
            { execArgv: process.execArgv },
          );
          child.once('message', (message) => resolve(message as ClientReport));
          child.once('error', reject);
        }),
    ),
  );
}

function summarize(kind: Kind, reports: ClientReport[]): PhaseResult {
  const latencies = reports.flatMap((report) => report.latencies).sort((a, b) => a - b);
  const at = (q: number) =>
    latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] ?? 0;
  const causes = new Map<string, number>();
  for (const report of reports) {
    for (const [cause, count] of report.causes) causes.set(cause, (causes.get(cause) ?? 0) + count);
  }
  return {
    kind,
    requests: latencies.length,
    failed: reports.reduce((sum, report) => sum + report.failed, 0),
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    causes: [...causes],
  };
}

const row = (name: string, result: PhaseResult, seconds: number) =>
  `${name.padEnd(30)} ${String(result.requests).padStart(7)} ${(result.requests / seconds).toFixed(0).padStart(7)} ${result.p50.toFixed(1).padStart(8)} ${result.p95.toFixed(1).padStart(8)} ${result.p99.toFixed(1).padStart(8)} ${String(result.failed).padStart(7)}\n`;

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    process.stderr.write('Set TEST_DATABASE_URL to a THROWAWAY PostgreSQL database.\n');
    process.exit(2);
  }
  const env = {
    DATABASE_URL: url,
    DATABASE_STARTUP_RETRIES: '0',
    RATE_LIMIT_MAX: '100000000',
    OPS_WEBHOOK_RATE_LIMIT_PER_MINUTE: '1000000',
    ALERT_WEBHOOK_TOKEN: TOKEN,
  };
  const migrate = createDatabase(testConfig(env), pino({ level: 'silent' }));
  await migrate.waitUntilReady();
  const migrated = await createMigrator(migrate.db).migrateToLatest();
  if (migrated.error) throw new Error('Migration failed', { cause: migrated.error });
  await sql`delete from ops_incidents where title like 'Load alert %'`.execute(migrate.db);
  await sql`delete from ops_alerts where fingerprint like 'load-%'`.execute(migrate.db);
  await migrate.close();

  const portal = {
    userId: randomUUID(),
    sessionId: randomUUID(),
    roles: ['PORTAL_ADMIN' as const],
    permissions: permissionsForRole('PORTAL_ADMIN'),
    tenant: null,
    expiresAt: new Date(Date.now() + 3_600_000),
  };
  const metrics = new PrometheusMetricsRecorder({
    service: 'oes-api',
    environment: 'load',
    defaultMetrics: false,
  });
  const built = await buildTestApp({
    env,
    logger: () => pino({ level: process.env.LOAD_LOG ?? 'silent' }, process.stderr),
    dbSettings: true,
    metrics,
    sessionResolver: {
      resolve: (request) =>
        Promise.resolve(request.headers['x-test-user'] === 'portal' ? portal : null),
    },
  });
  const server = built.app.server;
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  const socketPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\oes-alert-load-${String(process.pid)}`
      : join(tmpdir(), `oes-alert-load-${String(process.pid)}.sock`);
  await new Promise<void>((resolve) => server.listen(socketPath, 4_096, resolve));

  const timed = async (name: string, phases: Phase[]) => {
    const started = performance.now();
    const reports = await Promise.all(
      phases.map((phase) =>
        runPhase(socketPath, phase, CLIENTS).then((list) => summarize(phase.kind, list)),
      ),
    );
    const seconds = (performance.now() - started) / 1000;
    return { name, reports, seconds };
  };

  const only = process.env.PHASES?.split(',');
  const wanted = (name: string) => !only || only.includes(name);
  const plan: [string, Phase[]][] = [
    ['webhook', [{ kind: 'webhook', requests: REQUESTS, concurrency: CONCURRENCY }]],
    ['dashboard', [{ kind: 'dashboard', requests: REQUESTS, concurrency: CONCURRENCY }]],
    ['ping-idle', [{ kind: 'ping', requests: REQUESTS, concurrency: CONCURRENCY / 2 }]],
    [
      'ping-storm',
      [
        { kind: 'ping', requests: REQUESTS, concurrency: CONCURRENCY / 2 },
        { kind: 'webhook', requests: REQUESTS, concurrency: CONCURRENCY / 2 },
      ],
    ],
  ];
  const runs = [];
  for (const [name, phases] of plan) {
    if (wanted(name)) runs.push(await timed(name, phases));
  }

  // Consistency after the storm: one open row per distinct alert, every delivery counted once.
  const open = await sql<{ n: number; occurrences: string }>`
    select count(*)::int as n, coalesce(sum(occurrence_count), 0)::text as occurrences
    from ops_alerts where fingerprint like 'load-%' and status <> 'RESOLVED'`.execute(
    built.app.deps.db,
  );
  const incidents = await sql<{ n: number }>`
    select count(*)::int as n from ops_incidents where title like 'Load alert %'`.execute(
    built.app.deps.db,
  );
  const webhookDeliveries = runs
    .flatMap((run) => run.reports)
    .filter((report) => report.kind === 'webhook')
    .reduce((sum, report) => sum + report.requests - report.failed, 0);

  process.stdout.write(
    `\nAlerting load test: ${String(REQUESTS)} requests per phase, up to ${String(CONCURRENCY)} concurrent connections from ${String(CLIENTS)} client processes per phase, node ${process.version}\n\n`,
  );
  process.stdout.write(
    'phase                          requests   req/s   p50 ms   p95 ms   p99 ms  failed\n',
  );
  for (const run of runs) {
    for (const report of run.reports) {
      process.stdout.write(row(`${run.name} (${report.kind})`, report, run.seconds));
      if (report.causes.length > 0) {
        process.stderr.write(`  failures by cause: ${JSON.stringify(report.causes)}\n`);
      }
    }
  }
  process.stdout.write(
    `\nAfter the storm: ${String(open.rows[0]?.n)} open alert rows for ${String(DISTINCT_ALERTS)} distinct alerts (expected ${String(DISTINCT_ALERTS)}), ${String(open.rows[0]?.occurrences)} deliveries counted (webhook requests answered 200: ${String(webhookDeliveries)}), ${String(incidents.rows[0]?.n)} incidents for the P1 alerts (expected 5).\n`,
  );

  await new Promise((resolve) => server.close(resolve));
  await built.app.close();
  const failed = runs.flatMap((run) => run.reports).some((report) => report.failed > 0);
  if (failed || open.rows[0]?.n !== DISTINCT_ALERTS) process.exitCode = 1;
}

if (process.argv[2] === 'client') {
  const [, , , socketPath = '', kind = 'ping', requests, concurrency, offset] = process.argv;
  await clientMain(socketPath, kind as Kind, Number(requests), Number(concurrency), Number(offset));
} else {
  await main();
}
