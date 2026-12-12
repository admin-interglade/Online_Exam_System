/**
 * Queue load test (docs/message-queue.md "Load testing"). Runs the real outbox relay, PostgreSQL
 * broker and consumers in this process against DATABASE_URL, with probe messages whose handler
 * writes one processed-message record (a short idempotent transaction, like a wake-up that claims
 * a job). Measures:
 *
 *   1. Exam burst: EXAM_MESSAGES evaluation events written at once (1,000 students submitting
 *      together), relayed and consumed. Throughput and end-to-end latency (event written → handled).
 *   2. Isolation: the same burst while the reports queue is flooded with slow jobs, to check that
 *      low-priority work does not take exam-time capacity.
 *
 * Never run it against production. It refuses a database that is not on this machine unless
 * LOAD_TEST_ALLOW_REMOTE=true, and removes its own messages and records when it ends. It does not
 * read .env.
 *
 *   DATABASE_URL=postgres://… npx tsx scripts/queue-load-test.ts
 *   EXAM_MESSAGES=1000 REPORT_MESSAGES=300 REPORT_HANDLER_MS=200 EVALUATION_CONCURRENCY=4
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';

import { loadConfig } from '../src/config/index.js';
import { createDatabase } from '../src/database/client.js';
import { NoopMetricsRecorder } from '../src/observability/metrics.js';
import {
  createQueueRuntime,
  OutboxRelay,
  processOnce,
  QueueConsumer,
  type QueueHandler,
  type QueueName,
} from '../src/queue/index.js';

const SOURCE = 'load-test';
const env = process.env;
const examMessages = Number(env.EXAM_MESSAGES ?? 1_000);
const reportMessages = Number(env.REPORT_MESSAGES ?? 300);
const reportHandlerMs = Number(env.REPORT_HANDLER_MS ?? 200);
const evaluationConcurrency = Number(env.EVALUATION_CONCURRENCY ?? 4);

const logger = pino({ level: 'warn' });
const config = loadConfig({
  APP_ENV: 'test',
  COOKIE_SECRET: 'load-test-only-cookie-secret-0123456789',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  DATABASE_SSL_MODE: env.DATABASE_SSL_MODE ?? 'disable',
  DATABASE_POOL_MAX: env.DATABASE_POOL_MAX ?? '20',
  DATABASE_URL: env.DATABASE_URL ?? '',
  LOG_LEVEL: 'warn',
});
const database = createDatabase(config, logger);
const metrics = new NoopMetricsRecorder();
const runtime = createQueueRuntime(config, database.db, metrics);

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

function summary(latencies: number[], elapsedMs: number) {
  return {
    messages: latencies.length,
    elapsedSeconds: Number((elapsedMs / 1000).toFixed(2)),
    perSecond: Math.round(latencies.length / (elapsedMs / 1000)),
    endToEndMs: {
      p50: Math.round(percentile(latencies, 50)),
      p95: Math.round(percentile(latencies, 95)),
      p99: Math.round(percentile(latencies, 99)),
      max: Math.round(Math.max(0, ...latencies)),
    },
  };
}

async function writeEvents(queue: QueueName, count: number): Promise<void> {
  const rows = Array.from(
    { length: count },
    (_, index) =>
      sql`(${queue}, 'queue.probe', 1, ${`${SOURCE}:${randomUUID()}`}, ${SOURCE},
           ${JSON.stringify({ sequence: index, failTimes: 0 })}::jsonb)`,
  );
  for (let start = 0; start < rows.length; start += 500) {
    await sql`
      insert into outbox_events
        (queue, message_type, message_version, idempotency_key, source, payload)
      values ${sql.join(rows.slice(start, start + 500))}
    `.execute(database.db);
  }
}

function consumer(queue: QueueName, concurrency: number, handler: QueueHandler) {
  const settings = runtime.settings.get(queue);
  if (!settings) throw new Error(queue);
  return new QueueConsumer({
    settings: { ...settings, concurrency },
    broker: runtime.broker,
    deadLetters: runtime.deadLetters,
    handler,
    logger,
    metrics,
    pollIntervalMs: 20,
  });
}

/** Writes the processed-message record: one short transaction per message. */
function recordingHandler(latencies: number[], delayMs = 0): QueueHandler {
  return async (message) => {
    if (message.source !== SOURCE) return;
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    await processOnce(
      database.db,
      { consumer: SOURCE, idempotencyKey: message.idempotencyKey, messageId: message.messageId },
      () => Promise.resolve(),
    );
    latencies.push(Date.now() - Date.parse(message.occurredAt));
  };
}

async function relayUntilEmpty(relays: OutboxRelay[], stop: () => boolean): Promise<void> {
  await Promise.all(
    relays.map(async (relay) => {
      while (!stop()) {
        if (!(await relay.runOnce())) await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }),
  );
}

async function scenario(withReportFlood: boolean) {
  const examLatencies: number[] = [];
  const reportLatencies: number[] = [];
  const exam = consumer('exam.evaluation', evaluationConcurrency, recordingHandler(examLatencies));
  const reports = consumer('reports', 2, recordingHandler(reportLatencies, reportHandlerMs));
  const relays = [1, 2].map(
    () => new OutboxRelay(database.db, runtime.publisher, logger, config.queue.outbox.batchSize),
  );

  if (withReportFlood) {
    await writeEvents('reports', reportMessages);
    reports.start();
  }
  // Let the flood start before the exam burst arrives.
  if (withReportFlood) await new Promise((resolve) => setTimeout(resolve, 500));
  const startedAt = Date.now();
  await writeEvents('exam.evaluation', examMessages);
  exam.start();
  let done = false;
  const relaying = relayUntilEmpty(relays, () => done);
  while (examLatencies.length < examMessages && Date.now() - startedAt < 300_000) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const elapsed = Date.now() - startedAt;
  done = true;
  await relaying;
  await Promise.all([exam.stop(), reports.stop()]);
  return {
    exam: summary(examLatencies, elapsed),
    ...(withReportFlood
      ? { reportsHandledMeanwhile: reportLatencies.length, reportsQueued: reportMessages }
      : {}),
  };
}

async function cleanUp(): Promise<void> {
  await sql`delete from queue_messages where envelope ->> 'source' = ${SOURCE}`.execute(
    database.db,
  );
  await sql`delete from outbox_events where source = ${SOURCE}`.execute(database.db);
  await sql`delete from queue_processed_messages where consumer = ${SOURCE}`.execute(database.db);
}

async function main(): Promise<void> {
  if (!env.DATABASE_URL) throw new Error('Set DATABASE_URL (never a production database).');
  const host = new URL(env.DATABASE_URL).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(host) && env.LOAD_TEST_ALLOW_REMOTE !== 'true') {
    throw new Error(`Refusing ${host}: set LOAD_TEST_ALLOW_REMOTE=true for a non-local database.`);
  }
  await database.waitUntilReady();
  await cleanUp();
  const burst = await scenario(false);
  await cleanUp();
  const isolated = await scenario(true);
  await cleanUp();
  process.stdout.write(
    `${JSON.stringify(
      {
        settings: {
          examMessages,
          reportMessages,
          reportHandlerMs,
          evaluationConcurrency,
          reportConcurrency: 2,
          databasePoolMax: config.database.pool.max,
        },
        examBurst: burst,
        examBurstDuringReportFlood: isolated,
      },
      null,
      2,
    )}\n`,
  );
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => database.close());
