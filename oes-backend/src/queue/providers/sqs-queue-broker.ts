import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';

import { physicalQueueName } from '../queue.config.js';
import type { QueueName } from '../queue.constants.js';
import type { BrokerQueueStats, Delivery, QueueBroker, QueueEnvelope } from '../queue.types.js';

/** The part of the SDK client the broker uses (a fake in tests). */
export interface SqsClientLike {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
  destroy(): void;
}

export interface SqsBrokerOptions {
  /** `https://sqs.<region>.amazonaws.com/<account-id>/` */
  readonly queueUrlPrefix: string;
  readonly region: string;
  readonly prefix: string;
  /** Long-poll wait of one receive, in seconds (0–20). */
  readonly waitTimeSeconds?: number;
}

/** SQS caps visibility at 12 hours and a receive at 10 messages. */
const MAX_VISIBILITY_SECONDS = 43_200;
const MAX_RECEIVE = 10;

/**
 * AWS SQS standard queues (QUEUE_PROVIDER=sqs): one queue per catalog entry, named
 * `<prefix>-<queue>` (`oes-prod-exam-evaluation`). Credentials come from the default provider
 * chain (the task's IAM role), never from configuration; the client uses TLS.
 *
 * Retries keep the message and hide it for the delay (ChangeMessageVisibility), so
 * `ApproximateReceiveCount` is the attempt number. Dead letters are written to PostgreSQL by the
 * consumer and then deleted here; each queue should still get an SQS redrive policy (maxReceiveCount
 * above QUEUE_MAX_RETRIES) as a backstop for a consumer that crashes before it can record one
 * (docs/message-queue.md "Provisioning SQS").
 *
 * Not tested against real SQS: the tests drive it with a fake client.
 */
export class SqsQueueBroker implements QueueBroker {
  readonly provider = 'sqs' as const;
  private readonly client: SqsClientLike;

  constructor(
    private readonly options: SqsBrokerOptions,
    client?: SqsClientLike,
  ) {
    this.client = client ?? new SQSClient({ region: options.region, maxAttempts: 3 });
  }

  queueUrl(queue: QueueName): string {
    return `${this.options.queueUrlPrefix}${physicalQueueName(this.options.prefix, queue)}`;
  }

  async publish(
    queue: QueueName,
    message: QueueEnvelope,
    options: { delayMs?: number } = {},
  ): Promise<void> {
    await this.client.send(
      new SendMessageCommand({
        QueueUrl: this.queueUrl(queue),
        MessageBody: JSON.stringify(message),
        DelaySeconds: Math.min(900, Math.ceil(Math.max(0, options.delayMs ?? 0) / 1000)),
        MessageAttributes: {
          messageType: { DataType: 'String', StringValue: message.messageType },
          version: { DataType: 'Number', StringValue: String(message.version) },
        },
      }),
    );
  }

  async receive(
    queue: QueueName,
    max: number,
    visibilityMs: number,
    signal?: AbortSignal,
  ): Promise<Delivery[]> {
    if (max <= 0) return [];
    let output: unknown;
    try {
      output = await this.client.send(
        new ReceiveMessageCommand({
          QueueUrl: this.queueUrl(queue),
          MaxNumberOfMessages: Math.min(MAX_RECEIVE, max),
          VisibilityTimeout: visibilitySeconds(visibilityMs),
          WaitTimeSeconds: this.options.waitTimeSeconds ?? 10,
          MessageSystemAttributeNames: [
            'ApproximateReceiveCount',
            'ApproximateFirstReceiveTimestamp',
            'SentTimestamp',
          ],
        }),
        signal ? { abortSignal: signal } : undefined,
      );
    } catch (error: unknown) {
      // Shutdown interrupts the long poll: nothing was received.
      if (signal?.aborted) return [];
      throw error;
    }
    const messages = (output as { Messages?: SqsMessage[] }).Messages ?? [];
    return messages.flatMap((message) => {
      if (!message.ReceiptHandle || !message.MessageId) return [];
      const attributes = message.Attributes ?? {};
      return [
        {
          queue,
          body: parseBody(message.Body ?? ''),
          brokerMessageId: message.MessageId,
          handle: message.ReceiptHandle,
          deliveryCount: Number(attributes.ApproximateReceiveCount ?? 1),
          firstReceivedAt: timestamp(attributes.ApproximateFirstReceiveTimestamp),
          enqueuedAt: timestamp(attributes.SentTimestamp),
        },
      ];
    });
  }

  async ack(delivery: Delivery): Promise<void> {
    await this.client.send(
      new DeleteMessageCommand({
        QueueUrl: this.queueUrl(delivery.queue),
        ReceiptHandle: delivery.handle,
      }),
    );
  }

  async retry(delivery: Delivery, delayMs: number): Promise<void> {
    await this.client.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: this.queueUrl(delivery.queue),
        ReceiptHandle: delivery.handle,
        VisibilityTimeout: visibilitySeconds(delayMs),
      }),
    );
  }

  async extend(delivery: Delivery, visibilityMs: number): Promise<void> {
    await this.client.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: this.queueUrl(delivery.queue),
        ReceiptHandle: delivery.handle,
        VisibilityTimeout: visibilitySeconds(visibilityMs),
      }),
    );
  }

  async stats(queue: QueueName): Promise<BrokerQueueStats> {
    const output = (await this.client.send(
      new GetQueueAttributesCommand({
        QueueUrl: this.queueUrl(queue),
        AttributeNames: [
          'ApproximateNumberOfMessages',
          'ApproximateNumberOfMessagesNotVisible',
          'ApproximateNumberOfMessagesDelayed',
        ],
      }),
    )) as { Attributes?: Record<string, string> };
    const attributes = output.Attributes ?? {};
    return {
      ready: Number(attributes.ApproximateNumberOfMessages ?? 0),
      inFlight: Number(attributes.ApproximateNumberOfMessagesNotVisible ?? 0),
      delayed: Number(attributes.ApproximateNumberOfMessagesDelayed ?? 0),
      // SQS reports this only to CloudWatch (ApproximateAgeOfOldestMessage).
      oldestAgeSeconds: null,
    };
  }

  async ping(): Promise<void> {
    await this.stats('exam.evaluation');
  }

  async close(): Promise<void> {
    this.client.destroy();
  }
}

interface SqsMessage {
  MessageId?: string;
  ReceiptHandle?: string;
  Body?: string;
  Attributes?: Record<string, string>;
}

function visibilitySeconds(ms: number): number {
  return Math.min(MAX_VISIBILITY_SECONDS, Math.max(0, Math.ceil(ms / 1000)));
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return body;
  }
}

function timestamp(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? null : date;
}
