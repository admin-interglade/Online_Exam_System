import { z } from 'zod';

import type { QueueName } from './queue.constants.js';

/**
 * The standard, versioned message structure (docs/message-queue.md "Message structure"). Every
 * message published to any queue is this envelope; the consumer validates it, then the payload
 * against the schema registered for `messageType` + `version`.
 *
 * `organizationId` is not in the story's list: it is added so dead letters can be shown only to
 * the tenant they belong to.
 */
export const queueEnvelopeSchema = z.object({
  messageId: z.uuid(),
  messageType: z
    .string()
    .max(100)
    .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/, 'must be dotted lowercase, e.g. job.available'),
  version: z.number().int().min(1).max(1_000),
  occurredAt: z.iso.datetime({ offset: true }),
  source: z.string().min(1).max(200),
  correlationId: z.string().min(1).max(200),
  /** The HTTP request that caused the message (docs/structured-logging-api.md); optional. */
  requestId: z.string().min(1).max(200).optional(),
  /** W3C Trace Context of the span that caused the message (docs/apm-tracing-metrics-api.md). */
  traceparent: z.string().min(1).max(100).optional(),
  tracestate: z.string().min(1).max(500).optional(),
  idempotencyKey: z.string().min(1).max(300),
  organizationId: z.uuid().nullable(),
  payload: z.record(z.string(), z.unknown()),
});

export type QueueEnvelope = z.infer<typeof queueEnvelopeSchema>;

/** A received message. `body` is the parsed JSON (or the raw text when it is not JSON). */
export interface Delivery {
  readonly queue: QueueName;
  readonly body: unknown;
  /** The broker's id of the message (a UUID with both providers). */
  readonly brokerMessageId: string;
  /** Broker-specific receipt; only the broker that produced it reads it. */
  readonly handle: string;
  /** 1 on the first delivery. */
  readonly deliveryCount: number;
  readonly firstReceivedAt: Date | null;
  readonly enqueuedAt: Date | null;
}

export interface BrokerQueueStats {
  /** Messages waiting to be received now. */
  readonly ready: number;
  /** Received and not yet acknowledged. */
  readonly inFlight: number;
  /** Waiting for a retry delay. */
  readonly delayed: number;
  /** Age of the oldest message not yet acknowledged; null when the broker cannot tell. */
  readonly oldestAgeSeconds: number | null;
}

/**
 * The broker port. Providers: PostgreSQL (`postgres`, default) and AWS SQS (`sqs`). Everything
 * else (envelope, validation, retries, dead letters, metrics) is provider-independent and lives
 * in the publisher and consumer.
 */
export interface QueueBroker {
  readonly provider: 'postgres' | 'sqs';
  /** Resolves only once the broker has durably accepted the message. */
  publish(queue: QueueName, message: QueueEnvelope, options?: { delayMs?: number }): Promise<void>;
  /** Up to `max` messages, invisible to other consumers for `visibilityMs`. */
  receive(
    queue: QueueName,
    max: number,
    visibilityMs: number,
    signal?: AbortSignal,
  ): Promise<Delivery[]>;
  /** Removes a processed message. A stale delivery (redelivered since) is ignored. */
  ack(delivery: Delivery): Promise<void>;
  /** Makes the message visible again after `delayMs`. */
  retry(delivery: Delivery, delayMs: number, error: string): Promise<void>;
  /** Keeps a message invisible for another `visibilityMs` while its handler runs. */
  extend(delivery: Delivery, visibilityMs: number): Promise<void>;
  stats(queue: QueueName): Promise<BrokerQueueStats>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

/** A failure that retrying cannot fix: the message goes to the dead-letter queue at once. */
export class PermanentMessageError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PermanentMessageError';
  }
}

/** A failure worth retrying (timeouts, an unavailable database or provider). The default. */
export class TransientMessageError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TransientMessageError';
  }
}

/** What a handler receives: the validated envelope with a typed payload. */
export interface QueueMessage<P = Record<string, unknown>> extends Omit<QueueEnvelope, 'payload'> {
  readonly payload: P;
}

export interface HandlerContext {
  readonly queue: QueueName;
  readonly deliveryCount: number;
}

export type QueueHandler = (message: QueueMessage, context: HandlerContext) => Promise<void>;
