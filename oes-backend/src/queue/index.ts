/**
 * Message queue infrastructure (docs/message-queue.md, ADR 0024). Business modules use
 * `addOutboxEvent` (or a trigger on their job table) to publish, and bind their background jobs to
 * a queue with `BackgroundJob.queue`; the rest is wired by `server.ts`.
 */
export type { QueueSettings } from './queue.config.js';
export { physicalQueueName, queueSettings } from './queue.config.js';
export type { QueueDefinition, QueueName, QueuePriority } from './queue.constants.js';
export {
  DEAD_LETTER_SUFFIX,
  DEFAULT_RETRY_DELAYS_SECONDS,
  isQueueName,
  QUEUE_CATALOG,
  QUEUE_NAMES,
} from './queue.constants.js';
export type { DeliveryOutcome } from './queue.consumer.js';
export { QueueConsumer } from './queue.consumer.js';
export type { DeadLetterRecord } from './queue.dlq.js';
export { DeadLetterStore } from './queue.dlq.js';
export type { JobAvailablePayload, MessageType } from './queue.messages.js';
export { MESSAGE_TYPES, validateMessage } from './queue.messages.js';
export { QUEUE_METRICS } from './queue.metrics.js';
export type { QueueAlert, QueueHealth, QueueSystemHealth } from './queue.monitor.js';
export { collectQueueHealth, QueueMonitor } from './queue.monitor.js';
export type { OutboxEventInput } from './queue.outbox.js';
export { addOutboxEvent, OutboxRelay, outboxStats, processOnce } from './queue.outbox.js';
export { buildEnvelope, QueuePublisher } from './queue.publisher.js';
export { classifyFailure, nextRetryDelayMs } from './queue.retry.js';
export type { QueueRuntime } from './queue.runtime.js';
export { createQueueRuntime } from './queue.runtime.js';
export type * from './queue.tables.js';
export type {
  BrokerQueueStats,
  Delivery,
  HandlerContext,
  QueueBroker,
  QueueEnvelope,
  QueueHandler,
  QueueMessage,
} from './queue.types.js';
export { PermanentMessageError, TransientMessageError } from './queue.types.js';
export type { BackgroundWorkPlan } from './queue.workers.js';
export { jobWakeHandler, planBackgroundWork } from './queue.workers.js';
