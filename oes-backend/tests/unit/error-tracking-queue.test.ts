import * as Sentry from '@sentry/node';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PollingWorker } from '../../src/common/jobs/polling-worker.js';
import { setErrorTracker } from '../../src/error-tracking/error-tracker.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import { QueueConsumer } from '../../src/queue/queue.consumer.js';
import { buildEnvelope } from '../../src/queue/queue.publisher.js';
import { type Delivery,PermanentMessageError } from '../../src/queue/queue.types.js';
import { fakeSentry } from '../helpers/fake-sentry.js';

/**
 * The queue consumer and the polling worker report failures to the error tracker without
 * changing what they do with the message or the job (docs/error-tracking-api.md decision 7).
 * No database: the broker and the dead-letter store are fakes that record what they were asked.
 */
const settings = {
  name: 'notifications',
  priority: 'normal',
  description: 'test',
  concurrency: 1,
  ackTimeoutMs: 30_000,
  retry: { maxAttempts: 3, delaysSeconds: [0, 0, 0], backoffEnabled: false },
  alerts: { depth: 1000, ageSeconds: 60, deadLetters: 1 },
} as const;

function harness(handler: () => Promise<void>) {
  const calls: string[] = [];
  const broker = {
    provider: 'postgres',
    ack: () => {
      calls.push('ack');
      return Promise.resolve();
    },
    retry: () => {
      calls.push('retry');
      return Promise.resolve();
    },
    extend: () => Promise.resolve(),
  };
  const deadLetters = {
    record: () => {
      calls.push('dead-letter');
      return Promise.resolve();
    },
  };
  const consumer = new QueueConsumer({
    settings: settings,
    broker: broker as never,
    deadLetters: deadLetters as never,
    handler,
    logger: pino({ level: 'silent' }),
    metrics: new NoopMetricsRecorder(),
    pollIntervalMs: 10,
  });
  const delivery = (deliveryCount: number): Delivery => ({
    queue: 'notifications',
    brokerMessageId: '11111111-1111-4111-8111-111111111111',
    handle: 'h',
    deliveryCount,
    firstReceivedAt: new Date(),
    enqueuedAt: new Date(),
    body: buildEnvelope({
      messageType: 'queue.probe',
      version: 1,
      source: 'test',
      idempotencyKey: 'k1',
      organizationId: '22222222-2222-4222-8222-222222222222',
      payload: { sequence: 1, failTimes: 0 },
      correlationId: 'cor_queuefail1',
      requestId: 'req_queuefail1',
    }),
  });
  return { consumer, delivery, calls };
}

describe('queue consumer error reporting', () => {
  afterEach(async () => {
    setErrorTracker(undefined);
    await Sentry.close(500);
  });

  it('does not report a retry, and still retries', async () => {
    const sentry = fakeSentry();
    setErrorTracker(sentry.tracker);
    const { consumer, delivery, calls } = harness(() => Promise.reject(new Error('smtp 421')));
    expect(await consumer.handle(delivery(1))).toBe('retried');
    await sentry.drain();
    expect(calls).toEqual(['retry']);
    expect(sentry.events).toHaveLength(0);
  });

  it('reports the final failure as a dead letter, linked to the original request', async () => {
    const sentry = fakeSentry();
    setErrorTracker(sentry.tracker);
    const { consumer, delivery, calls } = harness(() =>
      Promise.reject(new Error('smtp 550 final')),
    );
    expect(await consumer.handle(delivery(3))).toBe('dead_lettered');
    await sentry.drain();
    // Same queue behavior as before: recorded as a dead letter, then acknowledged.
    expect(calls).toEqual(['dead-letter', 'ack']);
    expect(sentry.events).toHaveLength(1);
    expect(sentry.events[0]?.tags).toMatchObject({
      dead_letter: 'true',
      queue: 'notifications',
      correlation_id: 'cor_queuefail1',
      request_id: 'req_queuefail1',
      'error.code': 'HANDLER_ERROR',
    });
    expect(sentry.events[0]?.release).toBe('notifications-worker@2026.10.30.1');
  });

  it('reports a permanent failure at once, and does not report a success', async () => {
    const sentry = fakeSentry();
    setErrorTracker(sentry.tracker);
    const failing = harness(() => Promise.reject(new PermanentMessageError('BAD_PAYLOAD', 'nope')));
    expect(await failing.consumer.handle(failing.delivery(1))).toBe('dead_lettered');
    const fine = harness(() => Promise.resolve());
    expect(await fine.consumer.handle(fine.delivery(1))).toBe('acked');
    await sentry.drain();
    expect(sentry.events).toHaveLength(1);
    expect(sentry.events[0]?.tags).toMatchObject({ 'error.code': 'BAD_PAYLOAD' });
  });

  it('a tracker that is off changes nothing', async () => {
    const { consumer, delivery, calls } = harness(() => Promise.reject(new Error('x')));
    expect(await consumer.handle(delivery(3))).toBe('dead_lettered');
    expect(calls).toEqual(['dead-letter', 'ack']);
  });
});

describe('polling worker error reporting', () => {
  afterEach(async () => {
    setErrorTracker(undefined);
    await Sentry.close(500);
    vi.useRealTimers();
  });

  it('reports a failed job and keeps the loop alive', async () => {
    const sentry = fakeSentry();
    setErrorTracker(sentry.tracker);
    let runs = 0;
    const worker = new PollingWorker(
      {
        name: 'bulk-student-uploads',
        runOnce: () => {
          runs += 1;
          return Promise.reject(new Error('import blew up'));
        },
      },
      { intervalMs: 10, logger: pino({ level: 'silent' }) },
    );
    worker.start();
    await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(2), { timeout: 2_000 });
    await worker.stop();
    await sentry.drain();
    expect(sentry.events.length).toBeGreaterThanOrEqual(1);
    expect(sentry.events[0]?.tags).toMatchObject({
      worker: 'bulk-student-uploads',
      operation: 'job.bulk-student-uploads',
    });
  });
});
