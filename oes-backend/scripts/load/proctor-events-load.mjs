#!/usr/bin/env node
/**
 * Load test of proctoring event ingestion (docs/proctoring-events-api.md, "Capacity").
 *
 * Simulates exam takers that each send a batch of events every few seconds to
 * POST /api/v1/student/exam-attempts/:id/proctor-events/batch, then reports throughput, latency
 * percentiles and errors, and exits 1 when the target is missed.
 *
 * Never run it against production: it writes events into real attempts. Use a staging copy with
 * test students who each have a running attempt. Login is rate limited, so the sessions are
 * prepared beforehand into a JSON file:
 *
 *   [{ "cookie": "oes_session=...", "attemptId": "uuid", "examSessionId": "abc12345..." }, ...]
 *
 * Usage:
 *   node scripts/load/proctor-events-load.mjs --base-url https://staging.example.org \
 *     --origin https://staging-app.example.org --sessions sessions.json \
 *     [--takers 1000] [--duration 300] [--interval 5] [--events 3] [--p95 500] [--max-errors 0.01]
 *
 * Each taker sends only review signals (WINDOW_BLUR, WINDOW_RESIZE), never violations, so no
 * attempt is force-submitted during the run. With fewer sessions than takers, sessions are shared
 * (takers on one attempt contend for its lock, which makes the run harsher, not easier).
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    'base-url': { type: 'string' },
    origin: { type: 'string' },
    sessions: { type: 'string' },
    takers: { type: 'string', default: '1000' },
    duration: { type: 'string', default: '300' },
    interval: { type: 'string', default: '5' },
    events: { type: 'string', default: '3' },
    p95: { type: 'string', default: '500' },
    'max-errors': { type: 'string', default: '0.01' },
  },
});

const required = (name) => {
  const value = values[name];
  if (!value) {
    process.stderr.write(`Missing --${name}\n`);
    process.exit(2);
  }
  return value;
};

const baseUrl = required('base-url').replace(/\/$/, '');
const origin = required('origin');
const sessions = JSON.parse(await readFile(required('sessions'), 'utf8'));
if (!Array.isArray(sessions) || sessions.length === 0) {
  process.stderr.write('The sessions file must be a non-empty JSON array\n');
  process.exit(2);
}
const takers = Number(values.takers);
const durationMs = Number(values.duration) * 1000;
const intervalMs = Number(values.interval) * 1000;
const eventsPerBatch = Math.min(50, Math.max(1, Number(values.events)));
const targetP95 = Number(values.p95);
const maxErrorRate = Number(values['max-errors']);

const latencies = [];
const statuses = new Map();
let sent = 0;
let failed = 0;
let eventCounter = 0;

const newId = (taker) => {
  eventCounter += 1;
  return `load-${taker.toString(36)}-${Date.now().toString(36)}-${eventCounter.toString(36)}`;
};

function eventsFor(taker) {
  return Array.from({ length: eventsPerBatch }, (_, index) =>
    index % 2 === 0
      ? { eventType: 'WINDOW_BLUR', eventId: newId(taker), occurredAt: new Date().toISOString() }
      : {
          eventType: 'WINDOW_RESIZE',
          eventId: newId(taker),
          occurredAt: new Date().toISOString(),
          metadata: { width: 1200, height: 800, screenWidth: 1920, screenHeight: 1080 },
        },
  );
}

async function sendBatch(taker, session) {
  const started = performance.now();
  let status = 'NETWORK';
  try {
    const response = await fetch(
      `${baseUrl}/api/v1/student/exam-attempts/${session.attemptId}/proctor-events/batch`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          cookie: session.cookie,
          'x-exam-session-id': session.examSessionId,
          'user-agent': 'oes-load-test/1.0',
        },
        body: JSON.stringify({
          events: eventsFor(taker),
          device: { platform: 'load-test', screen: '1920x1080' },
        }),
      },
    );
    await response.arrayBuffer();
    status = String(response.status);
    if (!response.ok) failed += 1;
  } catch {
    failed += 1;
  }
  sent += 1;
  latencies.push(performance.now() - started);
  statuses.set(status, (statuses.get(status) ?? 0) + 1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function taker(index, deadline) {
  const session = sessions[index % sessions.length];
  // Spread the first batches over one interval, as real takers start at different moments.
  await sleep(Math.random() * intervalMs);
  while (Date.now() < deadline) {
    const next = Date.now() + intervalMs * (0.9 + Math.random() * 0.2);
    await sendBatch(index, session);
    await sleep(Math.max(0, next - Date.now()));
  }
}

const percentile = (sorted, p) =>
  sorted.length === 0
    ? 0
    : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

process.stdout.write(
  `Running ${String(takers)} takers for ${String(durationMs / 1000)} s, a batch of ` +
    `${String(eventsPerBatch)} events every ${String(intervalMs / 1000)} s each...\n`,
);
const begin = Date.now();
const deadline = begin + durationMs;
await Promise.all(Array.from({ length: takers }, (_, index) => taker(index, deadline)));
const seconds = (Date.now() - begin) / 1000;

const sorted = [...latencies].sort((a, b) => a - b);
const p95 = percentile(sorted, 95);
const errorRate = sent === 0 ? 1 : failed / sent;
const report = {
  takers,
  seconds: Math.round(seconds),
  batches: sent,
  events: sent * eventsPerBatch,
  batchesPerSecond: Math.round((sent / seconds) * 10) / 10,
  latencyMs: {
    p50: Math.round(percentile(sorted, 50)),
    p95: Math.round(p95),
    p99: Math.round(percentile(sorted, 99)),
    max: Math.round(sorted.at(-1) ?? 0),
  },
  statuses: Object.fromEntries(statuses),
  errorRate: Math.round(errorRate * 10_000) / 10_000,
  target: { p95Ms: targetP95, maxErrorRate },
};
const passed = p95 <= targetP95 && errorRate <= maxErrorRate;
process.stdout.write(`${JSON.stringify(report, null, 2)}\n${passed ? 'PASS' : 'FAIL'}\n`);
process.exit(passed ? 0 : 1);
