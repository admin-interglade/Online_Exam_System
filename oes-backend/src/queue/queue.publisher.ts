import { randomUUID } from 'node:crypto';

import type { MetricsRecorder } from '../observability/metrics.js';
import { getCorrelationId, getRequestId } from '../observability/request-context.js';
import { injectTraceContext } from '../observability/tracing.js';

import type { QueueName } from './queue.constants.js';
import { forbiddenPayloadKey, validatePayload } from './queue.messages.js';
import { QUEUE_METRICS } from './queue.metrics.js';
import { type QueueBroker, type QueueEnvelope, queueEnvelopeSchema } from './queue.types.js';

export interface NewMessage {
  readonly messageType: string;
  readonly version: number;
  readonly source: string;
  readonly idempotencyKey: string;
  readonly organizationId: string | null;
  readonly payload: Record<string, unknown>;
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly traceparent?: string;
  readonly tracestate?: string;
  readonly messageId?: string;
  readonly occurredAt?: Date;
}

/**
 * A complete envelope. The correlation id is the caller's, else the current operation's (so a
 * message published inside a request or another message keeps the chain), else the message id.
 */
export function buildEnvelope(message: NewMessage): QueueEnvelope {
  const messageId = message.messageId ?? randomUUID();
  const requestId = message.requestId ?? getRequestId();
  const trace = message.traceparent
    ? { traceparent: message.traceparent, tracestate: message.tracestate }
    : injectTraceContext();
  return {
    messageId,
    messageType: message.messageType,
    version: message.version,
    occurredAt: (message.occurredAt ?? new Date()).toISOString(),
    source: message.source,
    correlationId: message.correlationId ?? getCorrelationId() ?? messageId,
    ...(requestId ? { requestId } : {}),
    ...(trace.traceparent ? { traceparent: trace.traceparent } : {}),
    ...(trace.tracestate ? { tracestate: trace.tracestate } : {}),
    idempotencyKey: message.idempotencyKey,
    organizationId: message.organizationId,
    payload: message.payload,
  };
}

/**
 * Publishes to the broker. Business code does not call this: it writes an outbox event in its
 * own transaction (`addOutboxEvent`) and the relay publishes. The publisher is for the relay and
 * for an operator's replay of a dead letter.
 *
 * Every message is checked before it leaves: a valid envelope, a registered type and version, a
 * valid payload, and no secret-looking keys. A message that fails is a programming error.
 */
export class QueuePublisher {
  constructor(
    private readonly broker: QueueBroker,
    private readonly metrics: MetricsRecorder,
  ) {}

  async publish(
    queue: QueueName,
    envelope: QueueEnvelope,
    options: { delayMs?: number } = {},
  ): Promise<void> {
    queueEnvelopeSchema.parse(envelope);
    validatePayload(envelope);
    const forbidden = forbiddenPayloadKey(envelope.payload);
    if (forbidden) {
      throw new Error(`Message payload key "${forbidden}" looks sensitive and is not allowed.`);
    }
    try {
      await this.broker.publish(queue, envelope, options);
    } catch (error: unknown) {
      this.metrics.increment(QUEUE_METRICS.publishFailures, { queue });
      throw error;
    }
    this.metrics.increment(QUEUE_METRICS.published, { queue, type: envelope.messageType });
  }
}
