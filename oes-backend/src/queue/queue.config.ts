import type { AppConfig } from '../config/index.js';

import {
  DEFAULT_RETRY_DELAYS_SECONDS,
  QUEUE_CATALOG,
  QUEUE_NAMES,
  type QueueName,
  type QueuePriority,
} from './queue.constants.js';
import type { RetryPolicy } from './queue.retry.js';

/** Everything a consumer and the monitor need to know about one queue. */
export interface QueueSettings {
  readonly name: QueueName;
  readonly priority: QueuePriority;
  readonly description: string;
  readonly concurrency: number;
  readonly ackTimeoutMs: number;
  readonly retry: RetryPolicy;
  readonly alerts: {
    readonly depth: number;
    readonly ageSeconds: number;
    readonly deadLetters: number;
  };
}

/** Catalog defaults, then the environment, then `QUEUE_OVERRIDES` for that queue. */
export function queueSettings(config: AppConfig['queue']): ReadonlyMap<QueueName, QueueSettings> {
  const settings = new Map<QueueName, QueueSettings>();
  for (const name of QUEUE_NAMES) {
    const definition = QUEUE_CATALOG[name];
    const override = config.overrides[name] ?? {};
    settings.set(name, {
      name,
      priority: definition.priority,
      description: definition.description,
      concurrency: override.concurrency ?? config.concurrency[name],
      ackTimeoutMs: (override.ackTimeoutSeconds ?? definition.ackTimeoutSeconds) * 1000,
      retry: {
        maxAttempts: override.maxAttempts ?? config.maxAttempts,
        delaysSeconds: override.retryDelaysSeconds ?? DEFAULT_RETRY_DELAYS_SECONDS,
        backoffEnabled: config.backoffEnabled,
      },
      alerts: {
        depth: override.alertDepth ?? config.alerts.depth,
        ageSeconds: override.alertAgeSeconds ?? config.alerts.ageSeconds,
        deadLetters: override.alertDeadLetters ?? config.alerts.deadLetters,
      },
    });
  }
  return settings;
}

/** The broker-side name: `oes-prod-exam-evaluation` (SQS allows letters, digits, - and _). */
export function physicalQueueName(prefix: string, queue: QueueName): string {
  return `${prefix}-${queue.replace(/\./g, '-')}`;
}
