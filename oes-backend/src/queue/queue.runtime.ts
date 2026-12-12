import type { Kysely } from 'kysely';

import type { AppConfig } from '../config/index.js';
import type { Database } from '../database/schema.js';
import type { MetricsRecorder } from '../observability/metrics.js';

import { PostgresQueueBroker } from './providers/postgres-queue-broker.js';
import { SqsQueueBroker } from './providers/sqs-queue-broker.js';
import { type QueueSettings, queueSettings } from './queue.config.js';
import type { QueueName } from './queue.constants.js';
import { DeadLetterStore } from './queue.dlq.js';
import { QueuePublisher } from './queue.publisher.js';
import type { QueueBroker } from './queue.types.js';

/** The queue infrastructure one process shares (`deps.queue`). */
export interface QueueRuntime {
  readonly broker: QueueBroker;
  readonly publisher: QueuePublisher;
  readonly deadLetters: DeadLetterStore;
  readonly settings: ReadonlyMap<QueueName, QueueSettings>;
  readonly config: AppConfig['queue'];
}

export function createQueueRuntime(
  config: AppConfig,
  db: Kysely<Database>,
  metrics: MetricsRecorder,
  broker?: QueueBroker,
): QueueRuntime {
  const sqs = config.queue.sqs;
  const chosen =
    broker ??
    (config.queue.provider === 'sqs' && sqs
      ? new SqsQueueBroker({
          queueUrlPrefix: sqs.queueUrlPrefix,
          region: sqs.region,
          prefix: config.queue.prefix,
        })
      : new PostgresQueueBroker(db));
  return {
    broker: chosen,
    publisher: new QueuePublisher(chosen, metrics),
    deadLetters: new DeadLetterStore(db),
    settings: queueSettings(config.queue),
    config: config.queue,
  };
}
