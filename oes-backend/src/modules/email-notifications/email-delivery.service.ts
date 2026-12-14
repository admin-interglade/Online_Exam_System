import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { EmailProvider } from '../../integrations/email/email-provider.js';
import { isProviderError } from '../../integrations/errors.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { EmailTemplatesRepository, renderEmail } from '../email-templates/index.js';

import { EmailNotificationsRepository } from './email-notifications.repository.js';
import {
  ATTEMPTS_EXHAUSTED_FAILURE,
  DELIVERY_LOCK_TIMEOUT_SECONDS,
  failureMessage,
  PROVIDER_EVENT_RACE_WINDOW_SECONDS,
  retryDelaySeconds,
  statusAfterProviderEvent,
  TEMPLATE_GONE_FAILURE,
  UNEXPECTED_FAILURE,
} from './email-notifications.rules.js';
import type { ProviderEventsBody, ProviderEventsResult } from './email-notifications.schemas.js';
import type { EmailNotificationRow } from './email-notifications.tables.js';

export interface EmailDeliveryDeps {
  readonly db: Kysely<Database>;
  readonly email: EmailProvider;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly maxAttempts: number;
  readonly retryBaseSeconds: number;
  readonly now?: () => Date;
}

type ProviderEventOutcome = 'applied' | 'duplicate' | 'ignored' | 'unknown' | 'race';

/**
 * Sends queued emails and applies the provider's delivery callbacks.
 *
 * Sending: the job claims one due email, renders it from the template version the email pinned
 * when it was queued, and hands it to the provider with an idempotency key that is the same for
 * every attempt, so a retry after a lost answer cannot deliver the email twice. A temporary
 * provider failure re-queues the email with a growing delay; a permanent one, or running out of
 * attempts, ends in FAILED. Every attempt and status change is recorded.
 *
 * Callbacks: each provider event is applied in its own transaction, and recorded under its
 * provider event id, so a repeated or re-sent callback changes nothing.
 */
export class EmailDeliveryService {
  constructor(private readonly deps: EmailDeliveryDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private get providerName(): string {
    return this.deps.email.name ?? 'email';
  }

  job(): BackgroundJob {
    return {
      name: 'email-notification-delivery',
      runOnce: () => this.runOnce(),
      queue: { name: 'notifications', source: 'email_notifications' },
    };
  }

  /** Sends at most one email. True when one was claimed. */
  async runOnce(): Promise<boolean> {
    const startedAt = this.now();
    const staleBefore = new Date(startedAt.getTime() - DELIVERY_LOCK_TIMEOUT_SECONDS * 1000);
    const claimed = await withTransaction(this.deps.db, async (trx) => {
      const repository = new EmailNotificationsRepository(trx);
      const row = await repository.claimNext(startedAt, staleBefore);
      if (row) {
        await repository.insertEvent({
          notificationId: row.id,
          from: 'QUEUED',
          to: 'PROCESSING',
          source: 'SYSTEM',
          detail: `Attempt ${String(row.attempts)} started`,
          occurredAt: startedAt,
        });
      }
      return row;
    });
    if (!claimed) return false;

    if (claimed.attempts > this.deps.maxAttempts) {
      // A worker died mid-send on the last attempt: do not send again.
      await this.fail(claimed, ATTEMPTS_EXHAUSTED_FAILURE, startedAt, false);
      return true;
    }
    const version = await new EmailTemplatesRepository(this.deps.db).versionById(
      claimed.template_version_id,
    );
    if (!version) {
      await this.fail(claimed, TEMPLATE_GONE_FAILURE, startedAt, true);
      return true;
    }
    const email = renderEmail(
      { subject: version.subject, htmlBody: version.html_body, textBody: version.text_body },
      claimed.payload,
    );
    try {
      const receipt = await this.deps.email.send({
        to: [claimed.recipient_email],
        subject: email.subject,
        text: email.text,
        html: email.html,
        template: claimed.event_type,
        // The same key for every attempt: the provider de-duplicates a retried send.
        idempotencyKey: `email-notification:${claimed.id}`,
      });
      await this.sent(claimed, receipt.providerMessageId, startedAt);
    } catch (error: unknown) {
      await this.sendFailed(claimed, error, startedAt);
    }
    return true;
  }

  private async sent(
    row: EmailNotificationRow,
    providerMessageId: string,
    startedAt: Date,
  ): Promise<void> {
    const at = this.now();
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new EmailNotificationsRepository(trx);
      const updated = await repository.markSent(row.id, {
        provider: this.providerName,
        providerMessageId,
        at,
      });
      if (!updated) return;
      getMetrics().increment(M.notificationSent, { channel: 'email', result: 'sent' });
      await repository.insertAttempt({
        notificationId: row.id,
        attemptNumber: row.attempts,
        outcome: 'SENT',
        provider: this.providerName,
        providerMessageId,
        startedAt,
        finishedAt: at,
      });
      await repository.insertEvent({
        notificationId: row.id,
        from: 'PROCESSING',
        to: 'SENT',
        source: 'SYSTEM',
        detail: 'Accepted by the email provider',
        provider: this.providerName,
        occurredAt: at,
      });
    });
  }

  private async sendFailed(
    row: EmailNotificationRow,
    error: unknown,
    startedAt: Date,
  ): Promise<void> {
    const provider = isProviderError(error) ? error : null;
    const failure = provider
      ? { code: provider.kind, message: failureMessage(provider.kind) }
      : UNEXPECTED_FAILURE;
    // Anything that is not a known provider failure may be temporary too.
    const retryable = provider ? provider.retryable : true;
    if (!retryable || row.attempts >= this.deps.maxAttempts) {
      this.deps.logger.error(
        {
          err: error,
          notificationId: row.id,
          operation: 'notification.email.delivery',
          errorCode: failure.code,
          retryCount: row.attempts,
        },
        'email delivery failed',
      );
      await this.fail(row, failure, startedAt, true);
      return;
    }
    const at = this.now();
    const delay = retryDelaySeconds(row.attempts, this.deps.retryBaseSeconds);
    const nextAttemptAt = new Date(at.getTime() + delay * 1000);
    this.deps.logger.warn(
      {
        err: error,
        notificationId: row.id,
        operation: 'notification.email.delivery',
        errorCode: failure.code,
        retryCount: row.attempts,
      },
      'email delivery will retry',
    );
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new EmailNotificationsRepository(trx);
      const updated = await repository.requeue(row.id, {
        nextAttemptAt,
        provider: this.providerName,
        code: failure.code,
        reason: failure.message,
      });
      if (!updated) return;
      getMetrics().increment(M.notificationSent, { channel: 'email', result: 'failed' });
      await repository.insertAttempt({
        notificationId: row.id,
        attemptNumber: row.attempts,
        outcome: 'FAILED',
        provider: this.providerName,
        errorCode: failure.code,
        errorMessage: failure.message,
        startedAt,
        finishedAt: at,
      });
      await repository.insertEvent({
        notificationId: row.id,
        from: 'PROCESSING',
        to: 'QUEUED',
        source: 'SYSTEM',
        detail: `Attempt ${String(row.attempts)} failed. Retry scheduled.`,
        provider: this.providerName,
        occurredAt: at,
      });
    });
  }

  private async fail(
    row: EmailNotificationRow,
    failure: { readonly code: string; readonly message: string },
    startedAt: Date,
    recordAttempt: boolean,
  ): Promise<void> {
    const at = this.now();
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new EmailNotificationsRepository(trx);
      const changed = await repository.markFailed(row.id, {
        provider: recordAttempt ? this.providerName : null,
        code: failure.code,
        reason: failure.message,
        at,
      });
      if (!changed) return false;
      if (recordAttempt) {
        getMetrics().increment(M.notificationSent, { channel: 'email', result: 'failed' });
        await repository.insertAttempt({
          notificationId: row.id,
          attemptNumber: row.attempts,
          outcome: 'FAILED',
          provider: this.providerName,
          errorCode: failure.code,
          errorMessage: failure.message,
          startedAt,
          finishedAt: at,
        });
      }
      await repository.insertEvent({
        notificationId: row.id,
        from: 'PROCESSING',
        to: 'FAILED',
        source: 'SYSTEM',
        detail: failure.message,
        occurredAt: at,
      });
      return true;
    });
    if (!updated) return;
    await this.deps.audit.record({
      action: 'email-notifications.notification.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'email-notification', id: row.id },
      tenant: { organizationId: row.organization_id },
      metadata: {
        reference: row.reference,
        eventType: row.event_type,
        attempts: row.attempts,
        code: failure.code,
      },
    });
  }

  // --- provider callbacks -------------------------------------------------------------------

  /**
   * Applies a signed batch of provider events. `retry` is true when an event names a message this
   * system does not know yet although it is recent: the provider should send the batch again
   * (our own record of the send may still be on its way). Re-sending is safe.
   */
  async applyProviderEvents(
    body: ProviderEventsBody,
  ): Promise<{ result: ProviderEventsResult; retry: boolean }> {
    const result: ProviderEventsResult = {
      received: body.events.length,
      applied: 0,
      duplicates: 0,
      ignored: 0,
      unknown: 0,
    };
    let retry = false;
    for (const event of body.events) {
      const outcome = await this.applyProviderEvent(body.provider, event);
      if (outcome === 'applied') result.applied += 1;
      else if (outcome === 'duplicate') result.duplicates += 1;
      else if (outcome === 'ignored') result.ignored += 1;
      else {
        result.unknown += 1;
        if (outcome === 'race') retry = true;
      }
    }
    return { result, retry };
  }

  private applyProviderEvent(
    provider: string,
    event: ProviderEventsBody['events'][number],
  ): Promise<ProviderEventOutcome> {
    const occurredAt = new Date(event.occurredAt);
    return withTransaction(this.deps.db, async (trx): Promise<ProviderEventOutcome> => {
      const repository = new EmailNotificationsRepository(trx);
      const row = await repository.findByProviderMessage(provider, event.providerMessageId);
      if (!row) {
        const age = this.now().getTime() - occurredAt.getTime();
        return age < PROVIDER_EVENT_RACE_WINDOW_SECONDS * 1000 ? 'race' : 'unknown';
      }
      const next = statusAfterProviderEvent(row.status, event.type);
      const reason = event.reason === undefined || event.reason === '' ? null : event.reason;
      const recorded = await repository.insertEvent({
        notificationId: row.id,
        from: row.status,
        to: next ?? row.status,
        source: 'PROVIDER',
        detail: next ? reason : `Provider reported ${event.type}; no change while ${row.status}`,
        provider,
        providerEventId: event.eventId,
        occurredAt,
      });
      if (!recorded) return 'duplicate';
      if (!next || next === 'QUEUED' || next === 'PROCESSING') return 'ignored';
      await repository.applyProviderStatus(
        row.id,
        next as 'DELIVERED' | 'BOUNCED' | 'FAILED',
        occurredAt,
        reason,
      );
      return 'applied';
    });
  }
}
