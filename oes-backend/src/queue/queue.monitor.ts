import { type Kysely, sql } from 'kysely';
import type { Logger } from 'pino';

import type { BackgroundJob } from '../common/jobs/polling-worker.js';
import type { Database } from '../database/schema.js';
import type { MetricsRecorder } from '../observability/metrics.js';

import { QUEUE_NAMES, type QueueName, type QueuePriority } from './queue.constants.js';
import { QUEUE_METRICS } from './queue.metrics.js';
import { outboxStats } from './queue.outbox.js';
import type { QueueRuntime } from './queue.runtime.js';
import type { BrokerQueueStats } from './queue.types.js';

export type QueueAlert = 'BACKLOG' | 'MESSAGE_AGE' | 'DEAD_LETTERS' | 'BROKER_UNAVAILABLE';

export interface QueueHealth {
  readonly name: QueueName;
  readonly priority: QueuePriority;
  readonly description: string;
  readonly concurrency: number;
  readonly ackTimeoutSeconds: number;
  readonly maxAttempts: number;
  /** null when the broker could not be asked. */
  readonly depth: BrokerQueueStats | null;
  readonly deadLetters: { readonly open: number; readonly oldestOpenAgeSeconds: number | null };
  readonly alerts: readonly QueueAlert[];
}

export interface QueueSystemHealth {
  readonly provider: 'postgres' | 'sqs';
  readonly brokerHealthy: boolean;
  readonly queues: readonly QueueHealth[];
  readonly outbox: {
    readonly pending: number;
    readonly due: number;
    readonly oldestDueAgeSeconds: number | null;
    readonly alert: boolean;
  };
}

/** Queue depth, message age, dead letters and the outbox, with the alerts each threshold raises. */
export async function collectQueueHealth(
  db: Kysely<Database>,
  runtime: QueueRuntime,
): Promise<QueueSystemHealth> {
  const [deadLetters, outbox, depths] = await Promise.all([
    runtime.deadLetters.counts(),
    outboxStats(db),
    Promise.all(
      QUEUE_NAMES.map((queue) =>
        runtime.broker.stats(queue).then(
          (stats) => stats,
          () => null,
        ),
      ),
    ),
  ]);
  const queues = QUEUE_NAMES.map((name, index): QueueHealth => {
    const settings = runtime.settings.get(name);
    if (!settings) throw new Error(`Queue ${name} has no settings.`);
    const depth = depths[index] ?? null;
    const dead = deadLetters.get(name) ?? { open: 0, oldestOpenAgeSeconds: null };
    const alerts: QueueAlert[] = [];
    if (!depth) alerts.push('BROKER_UNAVAILABLE');
    else {
      if (depth.ready + depth.delayed >= settings.alerts.depth) alerts.push('BACKLOG');
      if ((depth.oldestAgeSeconds ?? 0) >= settings.alerts.ageSeconds) alerts.push('MESSAGE_AGE');
    }
    if (dead.open >= settings.alerts.deadLetters) alerts.push('DEAD_LETTERS');
    return {
      name,
      priority: settings.priority,
      description: settings.description,
      concurrency: settings.concurrency,
      ackTimeoutSeconds: settings.ackTimeoutMs / 1000,
      maxAttempts: settings.retry.maxAttempts,
      depth,
      deadLetters: dead,
      alerts,
    };
  });
  return {
    provider: runtime.broker.provider,
    brokerHealthy: depths.every((depth) => depth !== null),
    queues,
    outbox: {
      ...outbox,
      alert: (outbox.oldestDueAgeSeconds ?? 0) >= runtime.config.alerts.ageSeconds,
    },
  };
}

/** Retention of what the queue leaves behind (docs/message-queue.md "Retention"). */
const RETENTION = { publishedOutboxDays: 7, processedMessagesDays: 14, handledDeadLetterDays: 90 };
const PURGE_BATCH = 10_000;

/**
 * Samples queue health into gauges, logs an alert for each threshold crossed, and purges old
 * published outbox events, processed-message records and handled dead letters. Runs every
 * QUEUE_MONITOR_INTERVAL_MS in every worker process (the numbers are global; alerting rules should
 * de-duplicate by queue).
 */
export class QueueMonitor implements BackgroundJob {
  readonly name = 'queue-monitor';

  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly runtime: QueueRuntime;
      readonly logger: Logger;
      readonly metrics: MetricsRecorder;
    },
  ) {}

  async runOnce(): Promise<boolean> {
    const { metrics, logger } = this.deps;
    const health = await collectQueueHealth(this.deps.db, this.deps.runtime);
    for (const queue of health.queues) {
      const labels = { queue: queue.name };
      if (queue.depth) {
        metrics.gauge(QUEUE_METRICS.depth, queue.depth.ready, { ...labels, state: 'ready' });
        metrics.gauge(QUEUE_METRICS.depth, queue.depth.inFlight, { ...labels, state: 'in_flight' });
        metrics.gauge(QUEUE_METRICS.depth, queue.depth.delayed, { ...labels, state: 'delayed' });
        if (queue.depth.oldestAgeSeconds !== null) {
          metrics.gauge(QUEUE_METRICS.oldestAge, queue.depth.oldestAgeSeconds, labels);
        }
      }
      metrics.gauge(QUEUE_METRICS.deadLetters, queue.deadLetters.open, labels);
      metrics.gauge(
        QUEUE_METRICS.deadLetterAge,
        queue.deadLetters.oldestOpenAgeSeconds ?? 0,
        labels,
      );
      for (const alert of queue.alerts) {
        metrics.increment(QUEUE_METRICS.alerts, { ...labels, alert });
        logger.warn(
          {
            alert,
            queue: queue.name,
            priority: queue.priority,
            depth: queue.depth,
            deadLetters: queue.deadLetters,
          },
          'queue alert',
        );
      }
    }
    metrics.gauge(QUEUE_METRICS.outboxPending, health.outbox.pending);
    metrics.gauge(QUEUE_METRICS.outboxAge, health.outbox.oldestDueAgeSeconds ?? 0);
    if (health.outbox.alert) {
      metrics.increment(QUEUE_METRICS.alerts, { alert: 'OUTBOX_AGE' });
      logger.warn({ alert: 'OUTBOX_AGE', outbox: health.outbox }, 'queue alert');
    }
    await this.purge();
    return false;
  }

  private async purge(): Promise<void> {
    const { db } = this.deps;
    await sql`
      delete from outbox_events where id in (
        select id from outbox_events
        where status = 'PUBLISHED'
          and published_at < now() - make_interval(days => ${RETENTION.publishedOutboxDays})
        limit ${PURGE_BATCH}
      )
    `.execute(db);
    await sql`
      delete from queue_processed_messages where ctid in (
        select ctid from queue_processed_messages
        where processed_at < now() - make_interval(days => ${RETENTION.processedMessagesDays})
        limit ${PURGE_BATCH}
      )
    `.execute(db);
    await this.deps.runtime.deadLetters.purgeHandled(RETENTION.handledDeadLetterDays);
  }
}
