/**
 * Per-call cost of the error tracker (docs/error-tracking-performance.md), measured in a tight
 * loop with CPU time, so a noisy machine does not hide it. No network: the transport is a stub.
 *
 *   npx tsx scripts/error-tracking-microbench.ts
 */
import * as Sentry from '@sentry/node';

import { sanitizeForTracking } from '../src/error-tracking/error-sanitizer.js';
import { ErrorTracker } from '../src/error-tracking/error-tracker.js';
import { NoopMetricsRecorder, setMetrics } from '../src/observability/metrics.js';
import { runWithCorrelation } from '../src/observability/request-context.js';

setMetrics(new NoopMetricsRecorder());

function microsPerCall(calls: number, fn: (index: number) => void): number {
  const before = process.cpuUsage();
  for (let index = 0; index < calls; index += 1) fn(index);
  const used = process.cpuUsage(before);
  return (used.user + used.system) / calls;
}

function tracker(limits: { perMinute: number; perFingerprint: number }) {
  return new ErrorTracker({
    dsn: 'https://publickey@sentry.invalid/1',
    environment: 'bench',
    version: '0.0.0',
    service: 'api',
    maxEventsPerMinute: limits.perMinute,
    maxPerFingerprintPerMinute: limits.perFingerprint,
    transport: (options) =>
      Sentry.createTransport(options, () => Promise.resolve({ statusCode: 200 })),
  });
}

const rows: [string, number][] = [];
const error = new Error('answer store failed');

// A disabled tracker: what every call site costs in a process without a DSN.
const off = new ErrorTracker({ environment: 'bench', version: '0.0.0', service: 'api' });
rows.push([
  'captureException, tracker off',
  microsPerCall(200_000, () => off.captureException(error)),
]);
rows.push([
  'addBreadcrumb, tracker off',
  microsPerCall(200_000, () => off.addBreadcrumb('operation', 'x')),
]);

// Rate limited: what an error storm costs once the limit is reached (the common case in a storm).
const limited = tracker({ perMinute: 1, perFingerprint: 1 });
limited.captureException(new Error('first'), { operation: 'exam.submit' });
rows.push([
  'captureException, rate limited (storm)',
  microsPerCall(100_000, (index) =>
    limited.captureException(new Error(`e${String(index)}`), { operation: 'exam.submit' }),
  ),
]);

await Sentry.close(500);

// Sent: building the context and queueing the event (the transport is a stub).
const sending = tracker({ perMinute: 1_000_000, perFingerprint: 1_000_000 });
rows.push([
  'captureException, sent (queued)',
  microsPerCall(5_000, (index) =>
    runWithCorrelation({ correlationId: `cor_bench${String(index)}00` }, () =>
      sending.captureException(new Error(`e${String(index)}`), {
        component: 'database',
        operation: 'exam.answer.save',
        route: '/api/v1/x/:id',
      }),
    ),
  ),
]);
rows.push([
  'addBreadcrumb, tracker on',
  microsPerCall(100_000, () =>
    sending.addBreadcrumb('operation', 'exam.answer.save completed', { durationMs: 3 }),
  ),
]);
rows.push([
  'sanitizeForTracking, small object',
  microsPerCall(100_000, () =>
    sanitizeForTracking({
      operation: 'exam.answer.save',
      durationMs: 3,
      answers: ['b'],
      token: 't',
    }),
  ),
]);

await Sentry.close(1_000);
process.stdout.write('\nError tracker, CPU microseconds per call\n\n');
for (const [name, value] of rows) {
  process.stdout.write(`${name.padEnd(42)} ${value.toFixed(2).padStart(9)} us\n`);
}
