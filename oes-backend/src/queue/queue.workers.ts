import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { type BackgroundJob, PollingWorker } from '../common/jobs/polling-worker.js';
import type { AppConfig } from '../config/index.js';
import type { Database } from '../database/schema.js';
import type { MetricsRecorder } from '../observability/metrics.js';

import type { QueueName } from './queue.constants.js';
import { QueueConsumer } from './queue.consumer.js';
import type { JobAvailablePayload } from './queue.messages.js';
import { QueueMonitor } from './queue.monitor.js';
import { OutboxRelay } from './queue.outbox.js';
import type { QueueRuntime } from './queue.runtime.js';
import { PermanentMessageError, type QueueHandler } from './queue.types.js';

/** Runs of a job per message: enough to drain a burst, bounded so a handler ends. */
const MAX_RUNS_PER_MESSAGE = 100;

/**
 * The handler of a queue whose messages wake module jobs: `job.available` names the job table, and
 * the job bound to that table runs until it finds nothing more to do. The job claims its rows
 * itself (FOR UPDATE SKIP LOCKED) and keeps their status, attempts and failures in its own table,
 * so a duplicate, late or replayed message only causes an empty run.
 */
export function jobWakeHandler(jobs: readonly BackgroundJob[]): QueueHandler {
  const bySource = new Map<string, BackgroundJob>();
  for (const job of jobs) if (job.queue) bySource.set(job.queue.source, job);
  return async (message) => {
    if (message.messageType !== 'job.available') {
      throw new PermanentMessageError(
        'UNEXPECTED_MESSAGE_TYPE',
        `This queue does not handle ${message.messageType}.`,
      );
    }
    const payload = message.payload as JobAvailablePayload;
    const job = bySource.get(payload.source);
    if (!job) {
      throw new PermanentMessageError(
        'UNKNOWN_JOB_SOURCE',
        `No job of this queue processes ${payload.source}.`,
      );
    }
    for (let run = 0; run < MAX_RUNS_PER_MESSAGE; run += 1) {
      if (!(await job.runOnce())) return;
    }
  };
}

export interface BackgroundWorkPlan {
  readonly pollers: readonly PollingWorker[];
  readonly consumers: readonly QueueConsumer[];
  /** Database connections the consumers may hold at once (for the pool-size warning). */
  readonly consumerConnections: number;
}

/**
 * Decides what this process runs (docs/message-queue.md "Worker deployments"):
 *
 * - Nothing when JOBS_ENABLED is false (an HTTP-only instance).
 * - Jobs bound to a queue this process consumes: a consumer for the queue, plus a slow recovery
 *   poll. Jobs bound to a queue it does not consume: nothing (another deployment owns them).
 * - With QUEUE_WORKERS_ENABLED=false, every job is polled as before the queue existed.
 * - Jobs bound to no queue: polled at JOBS_POLL_INTERVAL_MS, as before.
 * - The outbox relay and the queue monitor.
 */
export function planBackgroundWork(input: {
  readonly jobs: readonly BackgroundJob[];
  readonly config: AppConfig;
  readonly runtime: QueueRuntime;
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  readonly metrics: MetricsRecorder;
}): BackgroundWorkPlan {
  const { config, runtime, logger } = input;
  if (!config.jobs.enabled) return { pollers: [], consumers: [], consumerConnections: 0 };

  const consumed = new Set<QueueName>(
    config.queue.workers.enabled ? config.queue.workers.queues : [],
  );
  const poll = (job: BackgroundJob, intervalMs: number) =>
    new PollingWorker(job, {
      intervalMs,
      logger: logger.child({ component: 'jobs', job: job.name }),
    });

  const pollers: PollingWorker[] = [];
  const byQueue = new Map<QueueName, BackgroundJob[]>();
  for (const job of input.jobs) {
    if (!job.queue || !config.queue.workers.enabled) {
      pollers.push(poll(job, config.jobs.pollIntervalMs));
    } else if (consumed.has(job.queue.name)) {
      pollers.push(poll(job, config.queue.recoveryPollIntervalMs));
      byQueue.set(job.queue.name, [...(byQueue.get(job.queue.name) ?? []), job]);
    }
  }

  const consumers = [...byQueue].map(([queue, jobs]) => {
    const settings = runtime.settings.get(queue);
    if (!settings) throw new Error(`Queue ${queue} has no settings.`);
    return new QueueConsumer({
      settings,
      broker: runtime.broker,
      deadLetters: runtime.deadLetters,
      handler: jobWakeHandler(jobs),
      logger: logger.child({ component: 'queue-consumer', queue }),
      metrics: input.metrics,
      pollIntervalMs: config.queue.pollIntervalMs,
    });
  });

  if (config.queue.outbox.relayEnabled) {
    pollers.push(
      poll(
        new OutboxRelay(
          input.db,
          runtime.publisher,
          logger.child({ component: 'queue-outbox-relay' }),
          config.queue.outbox.batchSize,
        ),
        config.queue.pollIntervalMs,
      ),
    );
  }
  pollers.push(
    poll(
      new QueueMonitor({
        db: input.db,
        runtime,
        logger: logger.child({ component: 'queue-monitor' }),
        metrics: input.metrics,
      }),
      config.queue.monitorIntervalMs,
    ),
  );

  const consumerConnections = consumers.reduce(
    (total, consumer) => total + (runtime.settings.get(consumer.queue)?.concurrency ?? 0),
    0,
  );
  return { pollers, consumers, consumerConnections };
}
