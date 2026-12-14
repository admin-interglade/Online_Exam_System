import type { Logger } from 'pino';

import { reportWorkerFailure } from '../error-tracking/worker-error-handler.js';
import { M } from '../observability/metric-names.js';
import type { MetricsRecorder } from '../observability/metrics.js';
import { runWithCorrelation } from '../observability/request-context.js';
import { extractTraceContext, SpanKind, withSpan } from '../observability/tracing.js';

import type { QueueSettings } from './queue.config.js';
import type { DeadLetterStore } from './queue.dlq.js';
import { validateMessage } from './queue.messages.js';
import { QUEUE_METRICS } from './queue.metrics.js';
import { classifyFailure, nextRetryDelayMs } from './queue.retry.js';
import type { Delivery, QueueBroker, QueueHandler, QueueMessage } from './queue.types.js';

export interface QueueConsumerOptions {
  readonly settings: QueueSettings;
  readonly broker: QueueBroker;
  readonly deadLetters: DeadLetterStore;
  readonly handler: QueueHandler;
  readonly logger: Logger;
  readonly metrics: MetricsRecorder;
  /** Wait between receives when the queue was empty (the SQS long poll waits on its own). */
  readonly pollIntervalMs: number;
}

export type DeliveryOutcome = 'acked' | 'retried' | 'dead_lettered' | 'abandoned';

/** Pause after a failed receive, doubling up to this. */
const MAX_RECEIVE_BACKOFF_MS = 30_000;

/**
 * Consumes one queue with its own concurrency, so each queue is an independent worker pool:
 * a backlog of reports never takes the slots of exam evaluation.
 *
 * For each message: validate (envelope, type, version, payload), run the handler, and only then
 * acknowledge. A failure is retried after the queue's backoff delay, or recorded as a dead letter
 * (in PostgreSQL) and removed once it is permanent or the attempts are used up. A message whose
 * dead letter could not be written stays in the broker and is tried again later: a message is
 * never dropped silently. While a handler runs, the message's visibility is extended (heartbeat),
 * so a long job is not redelivered to another worker; a crashed worker's message reappears after
 * the ack timeout.
 *
 * `stop()` stops receiving and waits for the messages in hand to finish.
 */
export class QueueConsumer {
  private stopped = true;
  private loop: Promise<void> | undefined;
  private readonly inFlight = new Set<Promise<DeliveryOutcome>>();
  private wake: AbortController = new AbortController();

  constructor(private readonly options: QueueConsumerOptions) {}

  get queue() {
    return this.options.settings.name;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.wake = new AbortController();
    this.options.metrics.gauge(QUEUE_METRICS.consumers, 1, { queue: this.queue });
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.wake.abort();
    await this.loop;
    await Promise.allSettled([...this.inFlight]);
    this.options.metrics.gauge(QUEUE_METRICS.consumers, 0, { queue: this.queue });
  }

  private async run(): Promise<void> {
    const { settings, broker, logger } = this.options;
    let receiveBackoffMs = 0;
    while (!this.stopped) {
      const free = settings.concurrency - this.inFlight.size;
      if (free <= 0) {
        await Promise.race(this.inFlight);
        continue;
      }
      let deliveries: Delivery[];
      try {
        deliveries = await broker.receive(
          this.queue,
          free,
          settings.ackTimeoutMs,
          this.wake.signal,
        );
        receiveBackoffMs = 0;
      } catch (error: unknown) {
        this.options.metrics.increment(QUEUE_METRICS.consumerErrors, {
          queue: this.queue,
          stage: 'receive',
        });
        receiveBackoffMs = Math.min(MAX_RECEIVE_BACKOFF_MS, Math.max(1_000, receiveBackoffMs * 2));
        if (receiveBackoffMs >= 4_000) {
          logger.error({ err: error, queue: this.queue }, 'queue receive failed');
        }
        await this.sleep(receiveBackoffMs);
        continue;
      }
      if (deliveries.length === 0) {
        await this.sleep(this.options.pollIntervalMs);
        continue;
      }
      for (const delivery of deliveries) {
        const task: Promise<DeliveryOutcome> = this.handle(delivery).finally(() => {
          this.inFlight.delete(task);
          this.options.metrics.gauge(QUEUE_METRICS.inFlight, this.inFlight.size, {
            queue: this.queue,
          });
        });
        this.inFlight.add(task);
      }
      this.options.metrics.gauge(QUEUE_METRICS.inFlight, this.inFlight.size, { queue: this.queue });
    }
  }

  /** Handles one delivery to completion. Public so tests can drive it without the loop. */
  async handle(delivery: Delivery): Promise<DeliveryOutcome> {
    const { settings, broker, metrics, logger } = this.options;
    const startedAt = performance.now();
    const heartbeat = setInterval(
      () => {
        broker.extend(delivery, settings.ackTimeoutMs).catch(() => {
          metrics.increment(QUEUE_METRICS.consumerErrors, { queue: this.queue, stage: 'extend' });
        });
      },
      Math.max(1_000, settings.ackTimeoutMs / 2),
    );
    heartbeat.unref();

    let message: QueueMessage | undefined;
    let outcome: DeliveryOutcome;
    try {
      message = validateMessage(delivery.body);
      const received = message;
      // The worker runs as part of the operation that published the message: same correlation id.
      await this.operation(delivery, received, () =>
        withSpan(
          `queue ${this.queue} process`,
          {
            operation: 'queue.process',
            queue: this.queue,
            message_type: received.messageType,
            retry_count: delivery.deliveryCount - 1,
          },
          async () => {
            logger.info(
              { messageType: received.messageType, deliveryCount: delivery.deliveryCount },
              'message received',
            );
            logger.info({ messageType: received.messageType }, 'processing started');
            await this.options.handler(received, {
              queue: this.queue,
              deliveryCount: delivery.deliveryCount,
            });
            logger.info(
              {
                messageType: received.messageType,
                durationMs: Math.round(performance.now() - startedAt),
              },
              'processing completed',
            );
          },
          {
            kind: SpanKind.CONSUMER,
            parent: extractTraceContext({
              ...(received.traceparent ? { traceparent: received.traceparent } : {}),
              ...(received.tracestate ? { tracestate: received.tracestate } : {}),
            }),
          },
        ),
      );
      outcome = await this.settle(delivery, () => broker.ack(delivery), 'ack', 'acked');
      if (outcome === 'acked') {
        const age = (Date.now() - Date.parse(message.occurredAt)) / 1000;
        if (Number.isFinite(age) && age >= 0) {
          metrics.observe(QUEUE_METRICS.endToEnd, age, {
            queue: this.queue,
            type: message.messageType,
          });
        }
      }
    } catch (error: unknown) {
      outcome = await this.fail(delivery, message, error);
    } finally {
      clearInterval(heartbeat);
    }
    const type = message?.messageType ?? 'unknown';
    metrics.increment(QUEUE_METRICS.consumed, { queue: this.queue, type, outcome });
    metrics.increment(M.workerJobs, {
      worker: this.queue,
      result: outcome === 'acked' ? 'success' : outcome === 'retried' ? 'retry' : 'failure',
    });
    metrics.observe(M.workerJobDuration, performance.now() - startedAt, { worker: this.queue });
    metrics.observe(QUEUE_METRICS.processing, (performance.now() - startedAt) / 1000, {
      queue: this.queue,
      type,
      outcome,
    });
    if (outcome === 'dead_lettered') {
      this.operation(delivery, message, () => {
        logger.error(
          {
            operation: 'queue.dead-letter',
            messageType: type,
            durationMs: Math.round(performance.now() - startedAt),
          },
          'message moved to the dead-letter queue',
        );
      });
    }
    return outcome;
  }

  /**
   * Runs `fn` as the operation of this message: the log lines (and outbox events, audit records,
   * database transactions) inside carry the message's correlation id, queue name, message id and
   * retry count. A message that could not even be parsed uses its broker id.
   */
  private operation<T>(delivery: Delivery, message: QueueMessage | undefined, fn: () => T): T {
    const raw = delivery.body as { correlationId?: unknown } | null;
    const correlationId =
      message?.correlationId ??
      (typeof raw?.correlationId === 'string' ? raw.correlationId.slice(0, 200) : undefined);
    return runWithCorrelation(
      {
        correlationId: correlationId ?? delivery.brokerMessageId,
        requestId: message?.requestId,
        service: `${this.queue}-worker`,
        fields: {
          queueName: this.queue,
          messageId: message?.messageId ?? delivery.brokerMessageId,
          retryCount: delivery.deliveryCount - 1,
          operation: 'queue.process',
        },
      },
      fn,
    );
  }

  private async fail(
    delivery: Delivery,
    message: QueueMessage | undefined,
    error: unknown,
  ): Promise<DeliveryOutcome> {
    const { settings, broker, deadLetters, logger } = this.options;
    const failure = classifyFailure(error);
    const delayMs =
      failure.kind === 'PERMANENT'
        ? null
        : nextRetryDelayMs(settings.retry, delivery.deliveryCount);
    const context = {
      queue: this.queue,
      messageId: message?.messageId ?? delivery.brokerMessageId,
      messageType: message?.messageType,
      correlationId: message?.correlationId,
      deliveryCount: delivery.deliveryCount,
      code: failure.code,
    };
    if (delayMs !== null) {
      this.operation(delivery, message, () => {
        logger.warn({ ...context, err: error, retryInMs: delayMs }, 'message failed, will retry');
        // Error tracking only notes the retry (a breadcrumb); it does not change the retry itself.
        reportWorkerFailure({
          worker: `${this.queue}-worker`,
          stage: 'retry',
          error,
          queue: this.queue,
          messageId: context.messageId,
          messageType: context.messageType,
          retryCount: delivery.deliveryCount - 1,
          code: failure.code,
        });
      });
      return this.settle(
        delivery,
        () => broker.retry(delivery, delayMs, `${failure.code}: ${failure.message}`),
        'retry',
        'retried',
      );
    }
    try {
      await deadLetters.record({
        delivery,
        reason: failure.kind === 'PERMANENT' ? 'PERMANENT' : 'RETRIES_EXHAUSTED',
        errorCode: failure.code,
        errorMessage: failure.message,
      });
    } catch (recordError: unknown) {
      // Not recorded, so not removed: the broker redelivers it after the visibility timeout and
      // the dead letter is attempted again.
      this.options.metrics.increment(QUEUE_METRICS.consumerErrors, {
        queue: this.queue,
        stage: 'dead_letter',
      });
      this.operation(delivery, message, () => {
        logger.error({ ...context, err: recordError }, 'dead letter could not be recorded');
        reportWorkerFailure({
          worker: `${this.queue}-worker`,
          stage: 'abandoned',
          error: recordError,
          queue: this.queue,
          messageId: context.messageId,
          messageType: context.messageType,
          retryCount: delivery.deliveryCount - 1,
          code: failure.code,
        });
      });
      return 'abandoned';
    }
    // The message is now a dead letter (recorded, about to be acknowledged): report the failure
    // that put it there, linked to the original request by the message's correlation id.
    this.operation(delivery, message, () => {
      reportWorkerFailure({
        worker: `${this.queue}-worker`,
        stage: 'dead_letter',
        error,
        queue: this.queue,
        messageId: context.messageId,
        messageType: context.messageType,
        retryCount: delivery.deliveryCount - 1,
        code: failure.code,
      });
    });
    return this.settle(delivery, () => broker.ack(delivery), 'ack', 'dead_lettered');
  }

  /** A broker call after handling; a failure leaves the message to its visibility timeout. */
  private async settle(
    delivery: Delivery,
    call: () => Promise<void>,
    stage: 'ack' | 'retry',
    outcome: DeliveryOutcome,
  ): Promise<DeliveryOutcome> {
    try {
      await call();
      return outcome;
    } catch (error: unknown) {
      this.options.metrics.increment(QUEUE_METRICS.consumerErrors, { queue: this.queue, stage });
      this.options.logger.error(
        { err: error, queue: this.queue, messageId: delivery.brokerMessageId, stage },
        'queue acknowledgement failed; the message will be redelivered',
      );
      return 'abandoned';
    }
  }

  private async sleep(ms: number): Promise<void> {
    if (this.stopped) return;
    const signal = this.wake.signal;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      timer.unref();
      function done() {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done, { once: true });
    });
  }
}
