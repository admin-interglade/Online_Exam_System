import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { MessageNotificationQueue } from '../message-notifications/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import { type AudienceMember, BroadcastsRepository } from './broadcasts.repository.js';
import {
  type BroadcastChannel,
  PROCESSING_LOCK_SECONDS,
  RECIPIENT_BATCH_SIZE,
  type SkipReason,
} from './broadcasts.rules.js';
import type { BroadcastRow } from './broadcasts.tables.js';

export interface BroadcastProcessorDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  /** Send attempts per SMS (the messaging module's setting). */
  readonly smsMaxAttempts: number;
  readonly now?: () => Date;
}

/** After a failed run the broadcast is tried again this much later. */
const RETRY_AFTER_SECONDS = 60;

/**
 * Sends broadcasts. One run claims one broadcast that is due (an immediate one, a scheduled one
 * whose time has come, or one whose run was interrupted), works out its audience now, and hands
 * every student to the existing notification services, one channel at a time:
 *
 * - Email and SMS go through their queues, which choose the template, respect the student's
 *   preferences and deliver with retries. Their notification rows carry the delivery status.
 * - In-app notifications are created directly.
 *
 * A recipient row is written before anything is queued, unique per broadcast, student and
 * channel, in the same transaction as the notification. A run that is repeated after a crash
 * skips what is already there, so nobody is notified twice. When nothing is waiting in a queue
 * any more, the broadcast is COMPLETED.
 */
export class BroadcastProcessor {
  private readonly emails = new EmailNotificationQueue();
  private readonly messages = new MessageNotificationQueue();

  constructor(private readonly deps: BroadcastProcessorDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private lockUntil(): Date {
    return new Date(this.now().getTime() + PROCESSING_LOCK_SECONDS * 1000);
  }

  job(): BackgroundJob {
    return { name: 'broadcast-processing', runOnce: () => this.runOnce() };
  }

  /** Processes at most one broadcast. True when there was something to do. */
  async runOnce(): Promise<boolean> {
    const repository = new BroadcastsRepository(this.deps.db);
    const claimed = await repository.claimDue(this.now(), this.lockUntil());
    if (!claimed) return this.completeFinished();
    try {
      await this.fanOut(claimed);
    } catch (error: unknown) {
      // Everything written so far is kept; the next run continues where this one stopped.
      this.deps.logger.error({ err: error, broadcastId: claimed.id }, 'broadcast run failed');
      await repository.releaseLock(
        claimed.id,
        new Date(this.now().getTime() + RETRY_AFTER_SECONDS * 1000),
      );
    }
    return true;
  }

  private async completeFinished(): Promise<boolean> {
    const completed = await new BroadcastsRepository(this.deps.db).completeFinished(this.now());
    for (const broadcast of completed) {
      await this.deps.audit.record({
        action: 'broadcasts.broadcast.completed',
        outcome: 'success',
        actor: { type: 'system' },
        resource: { type: 'broadcast', id: broadcast.id },
        tenant: { organizationId: broadcast.organization_id },
      });
    }
    return completed.length > 0;
  }

  private async fanOut(broadcast: BroadcastRow): Promise<void> {
    const repository = new BroadcastsRepository(this.deps.db);
    const targeting = {
      targetType: broadcast.target_type,
      schoolIds: broadcast.school_ids,
      categoryIds: broadcast.category_ids,
      examLevelIds: broadcast.exam_level_ids,
    };
    let cursor: string | null = null;
    for (;;) {
      const batch = await repository.audienceBatch(
        broadcast.organization_id,
        targeting,
        cursor,
        RECIPIENT_BATCH_SIZE,
      );
      if (batch.length === 0) break;
      await withTransaction(this.deps.db, async (trx) => {
        for (const member of batch) {
          for (const channel of broadcast.channels) {
            await this.notify(trx, broadcast, member, channel);
          }
        }
      });
      cursor = batch.at(-1)?.user_id ?? null;
      await repository.extendLock(broadcast.id, this.lockUntil());
    }
    const total = await repository.markResolved(broadcast.id, this.now());
    await this.deps.audit.record({
      action: 'broadcasts.broadcast.processed',
      outcome: 'success',
      actor: { type: 'system' },
      resource: { type: 'broadcast', id: broadcast.id },
      tenant: { organizationId: broadcast.organization_id },
      metadata: { reference: broadcast.reference, recipients: total, channels: broadcast.channels },
    });
  }

  private async notify(
    trx: DbExecutor,
    broadcast: BroadcastRow,
    member: AudienceMember,
    channel: BroadcastChannel,
  ): Promise<void> {
    const repository = new BroadcastsRepository(trx);
    const recipientId = await repository.reserveRecipient(broadcast.id, member.user_id, channel);
    if (!recipientId) return;
    const skip = (reason: SkipReason) =>
      repository.setRecipientOutcome(recipientId, { skipped: reason });
    const data = {
      title: broadcast.title,
      message: broadcast.message,
      studentName: member.full_name,
      schoolName: member.school_name,
    };
    const reference = { module: 'broadcasts', id: broadcast.id };
    const idempotencyKey = `broadcast:${broadcast.id}:${member.user_id}:${channel}`;

    if (channel === 'IN_APP') {
      const created = await new NotificationPublisher(trx).notify({
        organizationId: broadcast.organization_id,
        userId: member.user_id,
        category: 'ANNOUNCEMENT',
        title: broadcast.title,
        message: broadcast.message,
      });
      await repository.setRecipientOutcome(recipientId, { inAppNotificationId: created.id });
      return;
    }
    if (channel === 'EMAIL') {
      const result = await this.emails.enqueue(trx, {
        organizationId: broadcast.organization_id,
        eventType: 'BROADCAST_ANNOUNCEMENT',
        recipient: { userId: member.user_id, email: member.email, name: member.full_name },
        data,
        reference,
        idempotencyKey,
        now: this.now(),
      });
      await (result.queued
        ? repository.setRecipientOutcome(recipientId, {
            emailNotificationId: result.notificationId,
          })
        : skip(result.reason));
      return;
    }
    const result = await this.messages.enqueue(trx, {
      organizationId: broadcast.organization_id,
      channel: 'SMS',
      eventType: 'BROADCAST_ANNOUNCEMENT',
      recipient: { userId: member.user_id, phone: member.mobile, name: member.full_name },
      data,
      description: broadcast.title,
      reference,
      idempotencyKey,
      maxAttempts: this.deps.smsMaxAttempts,
      now: this.now(),
    });
    await (result.queued
      ? repository.setRecipientOutcome(recipientId, {
          messageNotificationId: result.notificationId,
        })
      : skip(result.reason));
  }
}
