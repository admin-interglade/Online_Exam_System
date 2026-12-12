/**
 * The queue catalog (docs/message-queue.md, ADR 0024). Every queue the platform publishes to is
 * listed here with its priority and default behaviour; nothing publishes to a queue that is not.
 *
 * A queue is added when a workload exists for it. `exam.answers`, `exam.proctor-events`,
 * `exam.snapshots` and `certificates` from the story are deliberately absent: answers and
 * proctoring events are written to PostgreSQL synchronously (the durability and enforcement
 * guarantees depend on it), there is no snapshot upload and no certificate feature yet.
 */
export const QUEUE_NAMES = ['exam.evaluation', 'notifications', 'bulk.uploads', 'reports'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export const QUEUE_PRIORITIES = ['high', 'normal', 'low'] as const;
export type QueuePriority = (typeof QUEUE_PRIORITIES)[number];

export interface QueueDefinition {
  readonly priority: QueuePriority;
  readonly description: string;
  /**
   * How long a received message stays invisible to other consumers. The consumer extends it
   * while the handler runs (heartbeat), so it bounds how quickly a crashed worker's message is
   * redelivered, not how long a job may take.
   */
  readonly ackTimeoutSeconds: number;
}

export const QUEUE_CATALOG: Readonly<Record<QueueName, QueueDefinition>> = {
  'exam.evaluation': {
    priority: 'high',
    description: 'Scoring of submitted attempts (and re-evaluations)',
    ackTimeoutSeconds: 120,
  },
  notifications: {
    priority: 'normal',
    description: 'Email, SMS and WhatsApp delivery',
    ackTimeoutSeconds: 60,
  },
  'bulk.uploads': {
    priority: 'normal',
    description: 'Registration of confirmed bulk student uploads',
    ackTimeoutSeconds: 300,
  },
  reports: {
    priority: 'low',
    description: 'School, financial and school-performance report exports',
    ackTimeoutSeconds: 300,
  },
};

/**
 * Retry delays in seconds, by attempt: the first delivery is immediate, the second waits 5 s,
 * then 30 s, 2 min and 10 min. Attempts past the end reuse the last delay.
 */
export const DEFAULT_RETRY_DELAYS_SECONDS: readonly number[] = [0, 5, 30, 120, 600];

/** The suffix of a queue's dead-letter queue name, as shown to operators (`reports.dlq`). */
export const DEAD_LETTER_SUFFIX = '.dlq';

export function isQueueName(value: string): value is QueueName {
  return (QUEUE_NAMES as readonly string[]).includes(value);
}

export function isQueuePriority(value: string): value is QueuePriority {
  return (QUEUE_PRIORITIES as readonly string[]).includes(value);
}
