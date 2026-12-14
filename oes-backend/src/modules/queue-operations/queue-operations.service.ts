import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import {
  buildPageMeta,
  type PaginationQuery,
  toLimitOffset,
} from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  collectQueueHealth,
  DEAD_LETTER_SUFFIX,
  type DeadLetterRecord,
  isQueueName,
  type QueueName,
  type QueueRuntime,
  validateMessage,
} from '../../queue/index.js';

import type {
  DEAD_LETTER_STATUSES,
  DeadLetterDetail,
  DeadLetterSummary,
  QueueOverview,
} from './queue-operations.schemas.js';

export interface QueueOperationsDeps {
  readonly db: Kysely<Database>;
  readonly queue: QueueRuntime;
  readonly audit: Auditor;
  readonly logger: Logger;
}

/**
 * Queue operations for Organization Admins (docs/message-queue.md "Dead letters"): health of every
 * queue, and the organization's dead letters with an audited replay or resolve. Queue depth is
 * platform-wide (it holds no tenant data); dead letters are shown only to their organization.
 */
export class QueueOperationsService {
  constructor(private readonly deps: QueueOperationsDeps) {}

  async overview(): Promise<QueueOverview> {
    const health = await collectQueueHealth(this.deps.db, this.deps.queue);
    return {
      provider: health.provider,
      brokerHealthy: health.brokerHealthy,
      queues: health.queues.map((queue) => ({
        name: queue.name,
        deadLetterQueue: `${queue.name}${DEAD_LETTER_SUFFIX}`,
        priority: queue.priority,
        description: queue.description,
        concurrency: queue.concurrency,
        ackTimeoutSeconds: queue.ackTimeoutSeconds,
        maxAttempts: queue.maxAttempts,
        depth: queue.depth,
        deadLetters: queue.deadLetters,
        alerts: [...queue.alerts],
      })),
      outbox: health.outbox,
    };
  }

  async list(
    principal: Principal,
    query: PaginationQuery & {
      queue?: QueueName;
      status: (typeof DEAD_LETTER_STATUSES)[number];
    },
  ): Promise<{ items: DeadLetterSummary[]; meta: ReturnType<typeof buildPageMeta> }> {
    const tenant = requireTenant(principal);
    const { limit, offset } = toLimitOffset(query);
    const { items, total } = await this.deps.queue.deadLetters.list({
      organizationId: tenant.organizationId,
      ...(query.queue ? { queue: query.queue } : {}),
      status: query.status,
      limit,
      offset,
    });
    return { items: items.map(toSummary), meta: buildPageMeta(query, total) };
  }

  async detail(principal: Principal, id: string): Promise<DeadLetterDetail> {
    return toDetail(await this.find(principal, id));
  }

  /**
   * Publishes the original message again (a new message id; the same idempotency key and
   * correlation id, so an idempotent consumer still recognizes work already done). The dead letter
   * is claimed first, so two operators cannot replay it twice; a failed publish releases it.
   */
  async replay(principal: Principal, id: string, reason: string): Promise<DeadLetterDetail> {
    const record = await this.find(principal, id);
    if (record.status !== 'OPEN') throw new AppError('DEAD_LETTER_ALREADY_HANDLED');
    const queue = record.queue;
    let envelope;
    try {
      if (!isQueueName(queue)) throw new Error('unknown queue');
      envelope = validateMessage(record.envelope);
    } catch {
      throw new AppError('DEAD_LETTER_NOT_REPLAYABLE');
    }
    const replayMessageId = randomUUID();
    const claimed = await this.deps.queue.deadLetters.markHandled(record.id, {
      status: 'REPLAYED',
      by: principal.userId,
      reason,
      replayMessageId,
    });
    if (!claimed) throw new AppError('DEAD_LETTER_ALREADY_HANDLED');
    try {
      await this.deps.queue.publisher.publish(queue, { ...envelope, messageId: replayMessageId });
    } catch (error: unknown) {
      await this.deps.queue.deadLetters.reopen(record.id);
      this.deps.logger.error({ err: error, deadLetterId: record.id }, 'dead letter replay failed');
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'The message could not be published. Try again later.',
      });
    }
    await this.deps.audit.record({
      action: 'queues.dead-letter.replayed',
      outcome: 'success',
      resource: { type: 'queue-dead-letter', id: record.id },
      metadata: {
        queue,
        messageId: record.messageId,
        messageType: record.messageType,
        replayMessageId,
        reason,
      },
    });
    return this.detail(principal, id);
  }

  /** Closes a dead letter without replaying it (fixed by other means, or not needed). */
  async resolve(principal: Principal, id: string, reason: string): Promise<DeadLetterDetail> {
    const record = await this.find(principal, id);
    if (record.status !== 'OPEN') throw new AppError('DEAD_LETTER_ALREADY_HANDLED');
    const resolved = await this.deps.queue.deadLetters.markHandled(record.id, {
      status: 'RESOLVED',
      by: principal.userId,
      reason,
    });
    if (!resolved) throw new AppError('DEAD_LETTER_ALREADY_HANDLED');
    await this.deps.audit.record({
      action: 'queues.dead-letter.resolved',
      outcome: 'success',
      resource: { type: 'queue-dead-letter', id: record.id },
      metadata: {
        queue: record.queue,
        messageId: record.messageId,
        messageType: record.messageType,
        reason,
      },
    });
    return this.detail(principal, id);
  }

  private async find(principal: Principal, id: string): Promise<DeadLetterRecord> {
    const tenant = requireTenant(principal);
    const record = await this.deps.queue.deadLetters.find(tenant.organizationId, id);
    if (!record) throw AppError.notFound('dead letter');
    return record;
  }
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function toSummary(record: DeadLetterRecord): DeadLetterSummary {
  return {
    id: record.id,
    queue: record.queue,
    deadLetterQueue: `${record.queue}${DEAD_LETTER_SUFFIX}`,
    messageId: record.messageId,
    messageType: record.messageType,
    messageVersion: record.messageVersion,
    correlationId: record.correlationId,
    reason: record.reason,
    errorCode: record.errorCode,
    errorMessage: record.errorMessage,
    deliveryCount: record.deliveryCount,
    deadLetteredAt: record.deadLetteredAt.toISOString(),
    status: record.status,
    handledAt: iso(record.handledAt),
    replayMessageId: record.replayMessageId,
  };
}

function toDetail(record: DeadLetterRecord): DeadLetterDetail {
  return {
    ...toSummary(record),
    idempotencyKey: record.idempotencyKey,
    firstReceivedAt: iso(record.firstReceivedAt),
    enqueuedAt: iso(record.enqueuedAt),
    handledBy: record.handledBy,
    handledReason: record.handledReason,
    envelope: record.envelope,
    allowedActions: record.status === 'OPEN' ? ['REPLAY', 'RESOLVE'] : [],
  };
}
