import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import { isProviderError } from '../../integrations/errors.js';
import type { SmsProvider } from '../../integrations/sms/sms-provider.js';
import type { WhatsAppProvider } from '../../integrations/whatsapp/whatsapp-provider.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { isEmailEventType } from '../email-templates/index.js';
import {
  isMessageEventType,
  MESSAGE_EVENTS,
  renderSms,
  SmsTemplatesRepository,
} from '../sms-templates/index.js';

import { MessageNotificationsRepository } from './message-notifications.repository.js';
import {
  allowedByPreferences,
  DELIVERY_LOCK_SECONDS,
  type Failure,
  failureMessage,
  FAILURES,
  PROVIDER_EVENT_RACE_WINDOW_SECONDS,
  retryDelaySeconds,
  statusAfterProviderEvent,
} from './message-notifications.rules.js';
import type { ProviderEventsBody, ProviderEventsResult } from './message-notifications.schemas.js';
import type { MessageNotificationRow } from './message-notifications.tables.js';
import { NotificationSettingsRepository } from './notification-settings.repository.js';

export interface MessageDeliveryDeps {
  readonly db: Kysely<Database>;
  readonly sms: SmsProvider;
  readonly whatsapp: WhatsAppProvider;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly retryBaseSeconds: number;
  readonly now?: () => Date;
}

type ProviderEventOutcome = 'applied' | 'duplicate' | 'ignored' | 'unknown' | 'race';

/** A send that cannot even be tried, with the status it ends in. */
class Unsendable extends Error {
  constructor(
    readonly failure: Failure,
    readonly status: 'FAILED' | 'EXPIRED' = 'FAILED',
  ) {
    super(failure.message);
  }
}

const isSensitive = (eventType: string) =>
  isMessageEventType(eventType) && MESSAGE_EVENTS[eventType].sensitive;

/**
 * Sends queued SMS and WhatsApp messages and applies the providers' delivery callbacks.
 *
 * Sending: the job claims one due message, builds it from the template it pinned when it was
 * queued, and hands it to the provider with an idempotency key that stays the same across
 * automatic retries. A temporary provider failure re-queues the message with a growing delay; a
 * permanent one ends in FAILED (REJECTED when the provider refused the message itself), and a
 * message past its useful life ends in EXPIRED. Every attempt and status change is recorded.
 *
 * When a message of an event with email fallback finally fails, the same event is queued as an
 * email in the same transaction, and the message keeps the link to it. Sensitive events (one-time
 * passwords) never fall back, and their values are deleted as soon as they leave the queue.
 */
export class MessageDeliveryService {
  private readonly emails = new EmailNotificationQueue();

  constructor(private readonly deps: MessageDeliveryDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private providerName(row: { channel: string }): string {
    return row.channel === 'SMS'
      ? (this.deps.sms.name ?? 'sms')
      : (this.deps.whatsapp.name ?? 'whatsapp');
  }

  job(): BackgroundJob {
    return {
      name: 'message-notification-delivery',
      runOnce: () => this.runOnce(),
      queue: { name: 'notifications', source: 'message_notifications' },
    };
  }

  /** Sends at most one message. True when one was claimed. */
  async runOnce(): Promise<boolean> {
    const startedAt = this.now();
    const lockedUntil = new Date(startedAt.getTime() + DELIVERY_LOCK_SECONDS * 1000);
    const claimed = await new MessageNotificationsRepository(this.deps.db).claimNext(
      startedAt,
      lockedUntil,
    );
    if (!claimed) return false;
    try {
      const receipt = await this.send(claimed, startedAt);
      await this.sent(claimed, receipt.providerMessageId, startedAt);
    } catch (error: unknown) {
      if (error instanceof Unsendable) {
        await this.end(claimed, error.status, error.failure, startedAt, false);
      } else {
        await this.sendFailed(claimed, error, startedAt);
      }
    }
    return true;
  }

  private async send(row: MessageNotificationRow, startedAt: Date) {
    if (row.expires_at && row.expires_at <= startedAt) {
      throw new Unsendable(FAILURES.expired, 'EXPIRED');
    }
    // A worker died mid-send on the last attempt: do not send again.
    if (row.attempts > row.max_attempts) throw new Unsendable(FAILURES.attemptsExhausted);
    const settings = new NotificationSettingsRepository(this.deps.db);
    const channel = await settings.channelSettings(row.organization_id);
    // The key changes only with a manual retry, which is meant to send again.
    const idempotencyKey = `message-notification:${row.id}:${String(row.manual_retries)}`;

    if (row.channel === 'SMS') {
      if (!channel.smsEnabled) throw new Unsendable(FAILURES.channelDisabled);
      const version = row.sms_template_version_id
        ? await new SmsTemplatesRepository(this.deps.db).versionById(row.sms_template_version_id)
        : undefined;
      if (!version) throw new Unsendable(FAILURES.templateGone);
      return this.deps.sms.send({
        to: row.recipient_phone,
        body: renderSms(version.body, row.payload).text,
        idempotencyKey,
        ...(channel.smsSenderId ? { senderId: channel.smsSenderId } : {}),
        ...(version.dlt_template_id ? { dltTemplateId: version.dlt_template_id } : {}),
      });
    }

    if (!channel.whatsappEnabled) throw new Unsendable(FAILURES.channelDisabled);
    const template = row.whatsapp_template_id
      ? await settings.whatsappTemplateById(row.whatsapp_template_id)
      : undefined;
    if (!template) throw new Unsendable(FAILURES.templateGone);
    if (template.approval_status !== 'APPROVED' || !template.listed_by_provider) {
      throw new Unsendable(FAILURES.templateNotApproved);
    }
    return this.deps.whatsapp.send({
      to: row.recipient_phone,
      templateName: template.provider_template_name,
      language: template.language,
      variables: template.variables.map((name) => row.payload[name] ?? ''),
      idempotencyKey,
    });
  }

  private async sent(
    row: MessageNotificationRow,
    providerMessageId: string,
    startedAt: Date,
  ): Promise<void> {
    const at = this.now();
    const provider = this.providerName(row);
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new MessageNotificationsRepository(trx);
      const updated = await repository.markSent(row, {
        provider,
        providerMessageId,
        at,
        clearPayload: isSensitive(row.event_type),
      });
      if (!updated) return;
      getMetrics().increment(M.notificationSent, {
        channel: row.channel.toLowerCase(),
        result: 'sent',
      });
      await repository.insertAttempt({
        notificationId: row.id,
        attemptNumber: row.attempts,
        outcome: 'SENT',
        provider,
        providerMessageId,
        startedAt,
        finishedAt: at,
      });
      await repository.insertEvent({
        notificationId: row.id,
        from: 'QUEUED',
        to: 'SENT',
        source: 'SYSTEM',
        detail: 'Accepted by the provider',
        provider,
        occurredAt: at,
      });
    });
  }

  private async sendFailed(
    row: MessageNotificationRow,
    error: unknown,
    startedAt: Date,
  ): Promise<void> {
    const providerError = isProviderError(error) ? error : null;
    const failure: Failure = providerError
      ? { code: providerError.kind, message: failureMessage(providerError.kind) }
      : FAILURES.unexpected;
    // Anything that is not a known provider failure may be temporary too.
    const retryable = providerError ? providerError.retryable : true;
    const expiresBeforeRetry = (at: Date) => row.expires_at !== null && row.expires_at <= at;
    const at = this.now();
    const nextAttemptAt = new Date(
      at.getTime() + retryDelaySeconds(row.attempts, this.deps.retryBaseSeconds) * 1000,
    );
    if (!retryable || row.attempts >= row.max_attempts || expiresBeforeRetry(nextAttemptAt)) {
      this.deps.logger.error(
        {
          err: error,
          notificationId: row.id,
          operation: 'notification.message.delivery',
          retryCount: row.attempts,
        },
        'message delivery failed',
      );
      // The provider refusing the message itself is a rejection, not a delivery failure.
      const status = providerError?.kind === 'bad_request' ? 'REJECTED' : 'FAILED';
      await this.end(row, status, failure, startedAt, true);
      return;
    }
    const provider = this.providerName(row);
    this.deps.logger.warn(
      {
        err: error,
        notificationId: row.id,
        operation: 'notification.message.delivery',
        retryCount: row.attempts,
      },
      'message delivery will retry',
    );
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new MessageNotificationsRepository(trx);
      const updated = await repository.requeue(row, {
        nextAttemptAt,
        provider,
        code: failure.code,
        reason: failure.message,
      });
      if (!updated) return;
      getMetrics().increment(M.notificationSent, {
        channel: row.channel.toLowerCase(),
        result: 'failed',
      });
      await repository.insertAttempt({
        notificationId: row.id,
        attemptNumber: row.attempts,
        outcome: 'FAILED',
        provider,
        errorCode: failure.code,
        errorMessage: failure.message,
        startedAt,
        finishedAt: at,
      });
      await repository.insertEvent({
        notificationId: row.id,
        from: 'QUEUED',
        to: 'QUEUED',
        source: 'SYSTEM',
        detail: `Attempt ${String(row.attempts)} failed. Retry scheduled.`,
        provider,
        occurredAt: at,
      });
    });
  }

  /** Ends a claimed message as FAILED, REJECTED or EXPIRED, and requests the email fallback. */
  private async end(
    row: MessageNotificationRow,
    status: 'FAILED' | 'EXPIRED' | 'REJECTED',
    failure: Failure,
    startedAt: Date,
    attempted: boolean,
  ): Promise<void> {
    const at = this.now();
    const provider = this.providerName(row);
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new MessageNotificationsRepository(trx);
      const changed = await repository.markEnded(row, {
        status,
        provider: attempted ? provider : null,
        code: failure.code,
        reason: failure.message,
        at,
        clearPayload: isSensitive(row.event_type),
      });
      if (!changed) return false;
      if (attempted) {
        getMetrics().increment(M.notificationSent, {
          channel: row.channel.toLowerCase(),
          result: 'failed',
        });
        await repository.insertAttempt({
          notificationId: row.id,
          attemptNumber: row.attempts,
          outcome: 'FAILED',
          provider,
          errorCode: failure.code,
          errorMessage: failure.message,
          startedAt,
          finishedAt: at,
        });
      }
      await repository.insertEvent({
        notificationId: row.id,
        from: 'QUEUED',
        to: status,
        source: 'SYSTEM',
        detail: failure.message,
        occurredAt: at,
      });
      await this.requestFallback(trx, row, at);
      return true;
    });
    if (!updated) return;
    await this.deps.audit.record({
      action: 'message-notifications.notification.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'message-notification', id: row.id },
      tenant: { organizationId: row.organization_id },
      metadata: {
        reference: row.reference,
        channel: row.channel,
        eventType: row.event_type,
        status,
        attempts: row.attempts,
        code: failure.code,
      },
    });
  }

  /**
   * Queues the same event as an email, once, when the event allows it. The outcome is stored on
   * the message either way, so the history can say why no email went out.
   */
  private async requestFallback(
    trx: DbExecutor,
    row: MessageNotificationRow,
    now: Date,
  ): Promise<void> {
    if (row.fallback_state !== 'NOT_REQUIRED' || !isMessageEventType(row.event_type)) return;
    const event = MESSAGE_EVENTS[row.event_type];
    if (!event.emailFallback || event.sensitive) return;
    const repository = new MessageNotificationsRepository(trx);
    const unavailable = (detail: string) =>
      repository.setFallback(row.id, { state: 'UNAVAILABLE', emailNotificationId: null, detail });

    if (!isEmailEventType(row.event_type)) {
      await unavailable('This event has no email version.');
      return;
    }
    if (!row.recipient_user_id) {
      await unavailable('The recipient has no account, so no email address is known.');
      return;
    }
    const settings = new NotificationSettingsRepository(trx);
    const user = await settings.userContact(row.recipient_user_id);
    if (!user) {
      await unavailable('The recipient account no longer exists.');
      return;
    }
    if (!allowedByPreferences(event, 'email', await settings.preferences(user.id))) {
      await unavailable('The recipient opted out of email notifications.');
      return;
    }
    try {
      const result = await this.emails.enqueue(trx, {
        organizationId: row.organization_id,
        eventType: row.event_type,
        language: row.language,
        recipient: { userId: user.id, email: user.email, name: row.recipient_name },
        data: row.payload,
        ...(row.reference_module && row.reference_id
          ? { reference: { module: row.reference_module, id: row.reference_id } }
          : {}),
        idempotencyKey: `message-fallback:${row.id}`,
        now,
      });
      if (result.queued) {
        await repository.setFallback(row.id, {
          state: 'REQUESTED',
          emailNotificationId: result.notificationId,
          detail: null,
        });
      } else {
        await unavailable(
          result.reason === 'OPTED_OUT'
            ? 'The recipient opted out of email notifications.'
            : 'No active email template exists for this event.',
        );
      }
    } catch (error: unknown) {
      this.deps.logger.error({ err: error, notificationId: row.id }, 'email fallback not queued');
      await unavailable('The fallback email could not be created.');
    }
  }

  // --- provider callbacks -------------------------------------------------------------------

  /**
   * Applies a signed batch of provider events. `retry` is true when an event names a message this
   * system does not know yet although it is recent: the provider should send the batch again.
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
    const organizations = new Set<string>();
    for (const event of body.events) {
      const { outcome, organizationId } = await this.applyProviderEvent(body.provider, event);
      if (organizationId) organizations.add(organizationId);
      if (outcome === 'applied') result.applied += 1;
      else if (outcome === 'duplicate') result.duplicates += 1;
      else if (outcome === 'ignored') result.ignored += 1;
      else {
        result.unknown += 1;
        if (outcome === 'race') retry = true;
      }
    }
    await new MessageNotificationsRepository(this.deps.db).touchWebhook(
      [...organizations],
      body.provider,
      this.now(),
    );
    return { result, retry };
  }

  private applyProviderEvent(
    provider: string,
    event: ProviderEventsBody['events'][number],
  ): Promise<{ outcome: ProviderEventOutcome; organizationId: string | null }> {
    const occurredAt = new Date(event.occurredAt);
    return withTransaction(this.deps.db, async (trx) => {
      const repository = new MessageNotificationsRepository(trx);
      const row = await repository.findByProviderMessage(provider, event.providerMessageId);
      if (!row) {
        const age = this.now().getTime() - occurredAt.getTime();
        const outcome: ProviderEventOutcome =
          age < PROVIDER_EVENT_RACE_WINDOW_SECONDS * 1000 ? 'race' : 'unknown';
        return { outcome, organizationId: null };
      }
      const organizationId = row.organization_id;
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
      if (!recorded) return { outcome: 'duplicate' as const, organizationId };
      if (!next || next === 'QUEUED' || next === 'SENT') {
        return { outcome: 'ignored' as const, organizationId };
      }
      await repository.applyProviderStatus(row.id, next, occurredAt, reason);
      if (next === 'FAILED' || next === 'EXPIRED' || next === 'REJECTED') {
        await this.requestFallback(trx, row, this.now());
      }
      return { outcome: 'applied' as const, organizationId };
    });
  }
}
