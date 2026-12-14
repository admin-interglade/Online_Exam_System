import { randomUUID } from 'node:crypto';

import {
  type ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  type ReceiveMessageCommand,
  SendMessageCommand,
} from '@aws-sdk/client-sqs';
import type { Kysely } from 'kysely';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';

import type { BackgroundJob } from '../../src/common/jobs/polling-worker.js';
import { ConfigValidationError } from '../../src/config/index.js';
import type { Database } from '../../src/database/schema.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import {
  buildEnvelope,
  classifyFailure,
  createQueueRuntime,
  jobWakeHandler,
  nextRetryDelayMs,
  PermanentMessageError,
  physicalQueueName,
  planBackgroundWork,
  type QueueBroker,
  queueSettings,
  TransientMessageError,
  validateMessage,
} from '../../src/queue/index.js';
import { type SqsClientLike, SqsQueueBroker } from '../../src/queue/providers/sqs-queue-broker.js';
import { forbiddenPayloadKey } from '../../src/queue/queue.messages.js';
import { testConfig } from '../helpers/test-app.js';

const probe = (payload: Record<string, unknown> = { sequence: 1, failTimes: 0 }) =>
  buildEnvelope({
    messageType: 'queue.probe',
    version: 1,
    source: 'test',
    idempotencyKey: 'probe:1',
    organizationId: randomUUID(),
    payload,
  });

describe('message validation', () => {
  it('accepts a registered type and version with a valid payload', () => {
    const message = validateMessage(probe());
    expect(message.messageType).toBe('queue.probe');
    expect(message.correlationId).toBe(message.messageId);
  });

  it.each([
    ['a non-object body', 'not json', 'INVALID_ENVELOPE'],
    ['a missing idempotency key', { ...probe(), idempotencyKey: '' }, 'INVALID_ENVELOPE'],
    ['an unknown type', { ...probe(), messageType: 'exam.unknown' }, 'UNSUPPORTED_MESSAGE_TYPE'],
    ['an unknown version', { ...probe(), version: 2 }, 'UNSUPPORTED_MESSAGE_VERSION'],
    ['an invalid payload', probe({ sequence: 'x', failTimes: 0 }), 'INVALID_PAYLOAD'],
  ])('refuses %s permanently', (_label, body, code) => {
    let error: unknown;
    try {
      validateMessage(body);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PermanentMessageError);
    expect((error as PermanentMessageError).code).toBe(code);
  });

  it('never quotes payload values in a validation error', () => {
    expect(() => validateMessage(probe({ sequence: 'secret-value', failTimes: 0 }))).toThrow(
      /^(?!.*secret-value)/,
    );
  });

  it('finds secret-looking keys at any depth, and leaves ordinary ones alone', () => {
    expect(forbiddenPayloadKey({ a: { b: [{ password: 'x' }] } })).toBe('password');
    expect(forbiddenPayloadKey({ accessToken: 'x' })).toBe('accessToken');
    expect(forbiddenPayloadKey({ otpCode: '1' })).toBe('otpCode');
    expect(forbiddenPayloadKey({ cardNumber: '4111' })).toBe('cardNumber');
    expect(forbiddenPayloadKey({ jobId: '1', source: 'x', passPercentage: 40 })).toBeNull();
  });
});

describe('retry policy', () => {
  const policy = { maxAttempts: 5, delaysSeconds: [0, 5, 30, 120, 600], backoffEnabled: true };

  it('follows the retry table and stops after the last attempt', () => {
    expect([1, 2, 3, 4, 5].map((attempt) => nextRetryDelayMs(policy, attempt))).toEqual([
      5_000,
      30_000,
      120_000,
      600_000,
      null,
    ]);
  });

  it('reuses the last delay past the table, and retries at once without backoff', () => {
    expect(nextRetryDelayMs({ ...policy, maxAttempts: 9, delaysSeconds: [0, 7] }, 6)).toBe(7_000);
    expect(nextRetryDelayMs({ ...policy, backoffEnabled: false }, 2)).toBe(0);
    expect(nextRetryDelayMs({ ...policy, maxAttempts: 1 }, 1)).toBeNull();
  });

  it('treats only bad messages as permanent', () => {
    expect(classifyFailure(new PermanentMessageError('X', 'bad')).kind).toBe('PERMANENT');
    expect(classifyFailure(new TransientMessageError('X', 'later')).kind).toBe('TRANSIENT');
    expect(
      classifyFailure(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })),
    ).toEqual({ kind: 'TRANSIENT', code: 'ECONNRESET', message: 'connection reset' });
    expect(classifyFailure('weird').code).toBe('HANDLER_ERROR');
  });
});

describe('queue configuration', () => {
  it('builds per-queue settings from the catalog, the environment and overrides', () => {
    const config = testConfig({
      QUEUE_REPORT_CONCURRENCY: '4',
      QUEUE_MAX_RETRIES: '3',
      QUEUE_OVERRIDES: JSON.stringify({
        reports: { ackTimeoutSeconds: 900, retryDelaysSeconds: [0, 60], alertAgeSeconds: 600 },
      }),
    });
    const settings = queueSettings(config.queue);
    expect(settings.get('reports')).toMatchObject({
      priority: 'low',
      concurrency: 4,
      ackTimeoutMs: 900_000,
      retry: { maxAttempts: 3, delaysSeconds: [0, 60], backoffEnabled: true },
      alerts: { depth: 1_000, ageSeconds: 600, deadLetters: 1 },
    });
    expect(settings.get('exam.evaluation')).toMatchObject({
      priority: 'high',
      concurrency: 2,
      ackTimeoutMs: 120_000,
      retry: { delaysSeconds: [0, 5, 30, 120, 600] },
    });
  });

  it('resolves worker queues from names and priority groups', () => {
    expect(testConfig().queue.workers.queues).toEqual([
      'exam.evaluation',
      'notifications',
      'bulk.uploads',
      'reports',
    ]);
    expect(testConfig({ QUEUE_WORKER_QUEUES: 'high' }).queue.workers.queues).toEqual([
      'exam.evaluation',
    ]);
    expect(testConfig({ QUEUE_WORKER_QUEUES: 'normal,reports' }).queue.workers.queues).toEqual([
      'notifications',
      'bulk.uploads',
      'reports',
    ]);
  });

  it.each([
    [{ QUEUE_PROVIDER: 'sqs' }, 'QUEUE_URL'],
    [{ QUEUE_PROVIDER: 'sqs', QUEUE_URL: 'https://sqs.ap-south-1.amazonaws.com/1' }, 'QUEUE_URL'],
    [{ QUEUE_WORKER_QUEUES: 'exam.answers' }, 'QUEUE_WORKER_QUEUES'],
    [{ QUEUE_OVERRIDES: '{nope' }, 'QUEUE_OVERRIDES'],
    [{ QUEUE_OVERRIDES: '{"reports":{"concurrency":0}}' }, 'QUEUE_OVERRIDES'],
    [{ QUEUE_OVERRIDES: '{"exam.answers":{}}' }, 'QUEUE_OVERRIDES'],
  ])('refuses %o', (env, variable) => {
    let error: unknown;
    try {
      testConfig(env);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect((error as ConfigValidationError).issues.join('\n')).toContain(variable);
  });

  it('reads the SQS region from the queue URL', () => {
    const config = testConfig({
      QUEUE_PROVIDER: 'sqs',
      QUEUE_URL: 'https://sqs.eu-west-1.amazonaws.com/123456789012/',
    });
    expect(config.queue.sqs).toEqual({
      queueUrlPrefix: 'https://sqs.eu-west-1.amazonaws.com/123456789012/',
      region: 'eu-west-1',
    });
    expect(physicalQueueName('oes-prod', 'exam.evaluation')).toBe('oes-prod-exam-evaluation');
  });
});

describe('SQS broker (fake client)', () => {
  const PREFIX = 'https://sqs.ap-south-1.amazonaws.com/123456789012/';

  function fake(responses: unknown[] = []) {
    const sent: { command: unknown; options?: { abortSignal?: AbortSignal } }[] = [];
    const client: SqsClientLike = {
      send: (command, options) => {
        sent.push({ command, ...(options ? { options } : {}) });
        return Promise.resolve(responses.shift() ?? {});
      },
      destroy: () => undefined,
    };
    const broker = new SqsQueueBroker(
      { queueUrlPrefix: PREFIX, region: 'ap-south-1', prefix: 'oes-test', waitTimeSeconds: 1 },
      client,
    );
    return { broker, sent };
  }

  it('publishes the envelope as the body, to the prefixed queue, with a delay in seconds', async () => {
    const { broker, sent } = fake();
    const message = probe();
    await broker.publish('exam.evaluation', message, { delayMs: 4_500 });
    const command = sent[0]?.command;
    expect(command).toBeInstanceOf(SendMessageCommand);
    expect((command as SendMessageCommand).input).toMatchObject({
      QueueUrl: `${PREFIX}oes-test-exam-evaluation`,
      MessageBody: JSON.stringify(message),
      DelaySeconds: 5,
      MessageAttributes: { messageType: { DataType: 'String', StringValue: 'queue.probe' } },
    });
  });

  it('maps received messages, their receive count and timestamps', async () => {
    const message = probe();
    const { broker, sent } = fake([
      {
        Messages: [
          {
            MessageId: randomUUID(),
            ReceiptHandle: 'receipt-1',
            Body: JSON.stringify(message),
            Attributes: {
              ApproximateReceiveCount: '3',
              SentTimestamp: '1765500000000',
              ApproximateFirstReceiveTimestamp: '1765500001000',
            },
          },
          { MessageId: randomUUID(), ReceiptHandle: 'receipt-2', Body: 'not json' },
        ],
      },
    ]);
    const deliveries = await broker.receive('reports', 25, 120_500);
    expect((sent[0]?.command as ReceiveMessageCommand).input).toMatchObject({
      QueueUrl: `${PREFIX}oes-test-reports`,
      MaxNumberOfMessages: 10,
      VisibilityTimeout: 121,
      WaitTimeSeconds: 1,
    });
    expect(deliveries[0]).toMatchObject({
      queue: 'reports',
      body: message,
      handle: 'receipt-1',
      deliveryCount: 3,
      enqueuedAt: new Date(1765500000000),
      firstReceivedAt: new Date(1765500001000),
    });
    expect(deliveries[1]).toMatchObject({ body: 'not json', deliveryCount: 1 });
  });

  it('acknowledges with DeleteMessage and retries or extends with ChangeMessageVisibility', async () => {
    const { broker, sent } = fake();
    const delivery = {
      queue: 'notifications' as const,
      body: {},
      brokerMessageId: randomUUID(),
      handle: 'receipt',
      deliveryCount: 1,
      firstReceivedAt: null,
      enqueuedAt: null,
    };
    await broker.ack(delivery);
    await broker.retry(delivery, 30_000);
    await broker.extend(delivery, 99_999_999);
    expect(sent[0]?.command).toBeInstanceOf(DeleteMessageCommand);
    expect((sent[1]?.command as ChangeMessageVisibilityCommand).input.VisibilityTimeout).toBe(30);
    // SQS caps visibility at 12 hours.
    expect((sent[2]?.command as ChangeMessageVisibilityCommand).input.VisibilityTimeout).toBe(
      43_200,
    );
  });

  it('reports approximate depth, and nothing when shutdown interrupts a long poll', async () => {
    const { broker, sent } = fake([
      {
        Attributes: {
          ApproximateNumberOfMessages: '12',
          ApproximateNumberOfMessagesNotVisible: '3',
          ApproximateNumberOfMessagesDelayed: '1',
        },
      },
    ]);
    expect(await broker.stats('reports')).toEqual({
      ready: 12,
      inFlight: 3,
      delayed: 1,
      oldestAgeSeconds: null,
    });
    expect(sent[0]?.command).toBeInstanceOf(GetQueueAttributesCommand);

    const aborted = new AbortController();
    aborted.abort();
    const failing = new SqsQueueBroker(
      { queueUrlPrefix: PREFIX, region: 'ap-south-1', prefix: 'oes-test' },
      { send: () => Promise.reject(new Error('aborted')), destroy: () => undefined },
    );
    expect(await failing.receive('reports', 5, 1_000, aborted.signal)).toEqual([]);
    await expect(failing.receive('reports', 5, 1_000)).rejects.toThrow('aborted');
  });
});

describe('job wake handler', () => {
  function job(source: string, results: boolean[]): BackgroundJob & { runs: number } {
    const state = {
      name: `job-${source}`,
      queue: { name: 'reports' as const, source },
      runs: 0,
      runOnce: () => {
        state.runs += 1;
        return Promise.resolve(results.shift() ?? false);
      },
    };
    return state;
  }

  const wake = (source: string) =>
    validateMessage(
      buildEnvelope({
        messageType: 'job.available',
        version: 1,
        source: 'db-trigger',
        idempotencyKey: `k:${randomUUID()}`,
        organizationId: null,
        payload: { source, jobId: randomUUID() },
      }),
    );

  it('runs the job bound to the table until it finds nothing more', async () => {
    const exports = job('school_report_exports', [true, true, false]);
    const other = job('financial_report_exports', [true]);
    await jobWakeHandler([exports, other])(wake('school_report_exports'), {
      queue: 'reports',
      deliveryCount: 1,
    });
    expect(exports.runs).toBe(3);
    expect(other.runs).toBe(0);
  });

  it('refuses, permanently, a table no job of the queue processes', async () => {
    await expect(
      jobWakeHandler([job('school_report_exports', [])])(wake('payments'), {
        queue: 'reports',
        deliveryCount: 1,
      }),
    ).rejects.toBeInstanceOf(PermanentMessageError);
  });
});

describe('background work plan', () => {
  const db = {} as unknown as Kysely<Database>;
  const metrics = new NoopMetricsRecorder();
  const logger = pino({ level: 'silent' });
  const jobs: BackgroundJob[] = [
    {
      name: 'evaluation',
      queue: { name: 'exam.evaluation', source: 'exam_evaluation_jobs' },
      runOnce: () => Promise.resolve(false),
    },
    {
      name: 'reports',
      queue: { name: 'reports', source: 'school_report_exports' },
      runOnce: () => Promise.resolve(false),
    },
    { name: 'sweep', runOnce: () => Promise.resolve(false) },
  ];
  const plan = (env: Record<string, string>) => {
    const config = testConfig(env);
    const runtime = createQueueRuntime(config, db, metrics, {} as QueueBroker);
    return planBackgroundWork({ jobs, config, runtime, db, logger, metrics });
  };

  it('runs nothing on an HTTP-only instance', () => {
    expect(plan({ JOBS_ENABLED: 'false' })).toEqual({
      pollers: [],
      consumers: [],
      consumerConnections: 0,
    });
  });

  it('consumes only its queues, polls their jobs for recovery, and leaves the others alone', () => {
    const work = plan({ QUEUE_WORKER_QUEUES: 'high' });
    expect(work.consumers.map((consumer) => consumer.queue)).toEqual(['exam.evaluation']);
    // evaluation (recovery poll) + sweep + outbox relay + monitor; the reports job is not run.
    expect(work.pollers).toHaveLength(4);
    expect(work.consumerConnections).toBe(2);
  });

  it('polls every job as before when queue workers are off', () => {
    const work = plan({ QUEUE_WORKERS_ENABLED: 'false' });
    expect(work.consumers).toEqual([]);
    expect(work.pollers).toHaveLength(jobs.length + 2);
  });
});
