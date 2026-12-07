import { sql } from 'kysely';

import type { SortField } from '../../common/http/pagination.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { DeliveryStatus, EventSource } from './email-notifications.rules.js';
import type { NOTIFICATION_SORT_FIELDS } from './email-notifications.schemas.js';
import type {
  EmailDeliveryAttemptRow,
  EmailNotificationEventRow,
  EmailNotificationRow,
  NewEmailNotificationRow,
} from './email-notifications.tables.js';

export interface NotificationFilters {
  readonly q?: string | undefined;
  readonly eventType?: string | undefined;
  readonly recipient?: string | undefined;
  readonly status?: DeliveryStatus | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly referenceModule?: string | undefined;
  readonly referenceId?: string | undefined;
}

type NotificationSort = SortField<(typeof NOTIFICATION_SORT_FIELDS)[number]>;

const SORT_COLUMNS = { createdAt: 'created_at', sentAt: 'sent_at' } as const;

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);

export interface NewStatusEvent {
  readonly notificationId: string;
  readonly from: DeliveryStatus | null;
  readonly to: DeliveryStatus;
  readonly source: EventSource;
  readonly detail?: string | null;
  readonly provider?: string | null;
  readonly providerEventId?: string | null;
  readonly occurredAt: Date;
}

/**
 * Data access of email notifications. Admin reads are scoped to the organization and student
 * reads to the recipient user, so a notification outside the caller's reach looks missing.
 * Every status change of the delivery job is guarded by the status it expects, so a job that
 * lost its claim changes nothing.
 */
export class EmailNotificationsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- queue --------------------------------------------------------------------------------

  /** Inserts a notification unless its idempotency key exists. Returns the new row, if any. */
  insert(values: NewEmailNotificationRow): Promise<EmailNotificationRow | undefined> {
    return this.db
      .insertInto('email_notifications')
      .values(values)
      .onConflict((conflict) =>
        conflict.columns(['organization_id', 'idempotency_key']).doNothing(),
      )
      .returningAll()
      .executeTakeFirst();
  }

  findByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<EmailNotificationRow | undefined> {
    return this.db
      .selectFrom('email_notifications')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('idempotency_key', '=', idempotencyKey)
      .executeTakeFirst();
  }

  /**
   * Records a status change. A provider event that was already recorded (same provider and event
   * id) inserts nothing and returns false.
   */
  async insertEvent(event: NewStatusEvent): Promise<boolean> {
    const result = await this.db
      .insertInto('email_notification_events')
      .values({
        notification_id: event.notificationId,
        from_status: event.from,
        to_status: event.to,
        source: event.source,
        detail: event.detail?.slice(0, 500) ?? null,
        provider: event.provider ?? null,
        provider_event_id: event.providerEventId ?? null,
        occurred_at: event.occurredAt,
      })
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst();
    return (result.numInsertedOrUpdatedRows ?? 0n) > 0n;
  }

  /**
   * Claims the oldest due email (or one whose worker died) for this worker. `FOR UPDATE SKIP
   * LOCKED` lets several instances poll the queue without sending an email twice.
   */
  async claimNext(now: Date, staleBefore: Date): Promise<EmailNotificationRow | undefined> {
    const { rows } = await sql<EmailNotificationRow>`
      update email_notifications
      set status = 'PROCESSING', attempts = attempts + 1, locked_at = ${now}
      where id = (
        select id from email_notifications
        where (status = 'QUEUED' and next_attempt_at <= ${now})
          or (status = 'PROCESSING' and locked_at < ${staleBefore})
        order by next_attempt_at, id
        for update skip locked
        limit 1
      )
      returning *
    `.execute(this.db);
    return rows[0];
  }

  async insertAttempt(values: {
    notificationId: string;
    attemptNumber: number;
    outcome: 'SENT' | 'FAILED';
    provider: string | null;
    providerMessageId?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    startedAt: Date;
    finishedAt: Date;
  }): Promise<void> {
    await this.db
      .insertInto('email_delivery_attempts')
      .values({
        notification_id: values.notificationId,
        attempt_number: values.attemptNumber,
        outcome: values.outcome,
        provider: values.provider,
        provider_message_id: values.providerMessageId ?? null,
        error_code: values.errorCode ?? null,
        error_message: values.errorMessage ?? null,
        started_at: values.startedAt,
        finished_at: values.finishedAt,
      })
      // A reclaimed job can reach the same attempt number again; the first record stands.
      .onConflict((conflict) => conflict.columns(['notification_id', 'attempt_number']).doNothing())
      .execute();
  }

  private async fromProcessing(
    id: string,
    values: Partial<{
      status: DeliveryStatus;
      provider: string | null;
      provider_message_id: string | null;
      sent_at: Date;
      failed_at: Date;
      next_attempt_at: Date;
      failure_code: string | null;
      failure_reason: string | null;
    }>,
    retry = false,
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('email_notifications')
      .set({
        ...values,
        locked_at: null,
        ...(retry ? { retry_count: sql<number>`retry_count + 1` } : {}),
      })
      .where('id', '=', id)
      .where('status', '=', 'PROCESSING')
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  markSent(
    id: string,
    values: { provider: string; providerMessageId: string; at: Date },
  ): Promise<boolean> {
    return this.fromProcessing(id, {
      status: 'SENT',
      provider: values.provider,
      provider_message_id: values.providerMessageId,
      sent_at: values.at,
      failure_code: null,
      failure_reason: null,
    });
  }

  requeue(
    id: string,
    values: { nextAttemptAt: Date; provider: string; code: string; reason: string },
  ): Promise<boolean> {
    return this.fromProcessing(
      id,
      {
        status: 'QUEUED',
        provider: values.provider,
        next_attempt_at: values.nextAttemptAt,
        failure_code: values.code,
        failure_reason: values.reason,
      },
      true,
    );
  }

  markFailed(
    id: string,
    values: { provider: string | null; code: string; reason: string; at: Date },
  ): Promise<boolean> {
    return this.fromProcessing(id, {
      status: 'FAILED',
      ...(values.provider ? { provider: values.provider } : {}),
      failed_at: values.at,
      failure_code: values.code,
      failure_reason: values.reason,
    });
  }

  /** Cancels emails of one business record that are still waiting. Returns the cancelled ids. */
  async cancelQueued(
    organizationId: string,
    referenceModule: string,
    referenceId: string,
    now: Date,
  ): Promise<string[]> {
    const rows = await this.db
      .updateTable('email_notifications')
      .set({ status: 'CANCELLED', cancelled_at: now, locked_at: null })
      .where('organization_id', '=', organizationId)
      .where('reference_module', '=', referenceModule)
      .where('reference_id', '=', referenceId)
      .where('status', '=', 'QUEUED')
      .returning('id')
      .execute();
    return rows.map((row) => row.id);
  }

  // --- provider callbacks -------------------------------------------------------------------

  /** The email a provider message id belongs to, locked for the status change. */
  findByProviderMessage(
    provider: string,
    providerMessageId: string,
  ): Promise<EmailNotificationRow | undefined> {
    return this.db
      .selectFrom('email_notifications')
      .selectAll()
      .where('provider', '=', provider)
      .where('provider_message_id', '=', providerMessageId)
      .orderBy('created_at', 'desc')
      .limit(1)
      .forUpdate()
      .executeTakeFirst();
  }

  async applyProviderStatus(
    id: string,
    status: 'DELIVERED' | 'BOUNCED' | 'FAILED',
    at: Date,
    reason: string | null,
  ): Promise<void> {
    await this.db
      .updateTable('email_notifications')
      .set({
        status,
        ...(status === 'DELIVERED' ? { delivered_at: at } : {}),
        ...(status === 'BOUNCED'
          ? { bounced_at: at, failure_code: 'bounced', failure_reason: reason }
          : {}),
        ...(status === 'FAILED'
          ? { failed_at: at, failure_code: 'provider_failed', failure_reason: reason }
          : {}),
      })
      .where('id', '=', id)
      .execute();
  }

  // --- history ------------------------------------------------------------------------------

  private filtered(organizationId: string, filters: NotificationFilters, timeZone: string) {
    let query = this.db
      .selectFrom('email_notifications')
      .where('organization_id', '=', organizationId);
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      query = query.where((eb) =>
        eb.or([
          eb('reference', 'ilike', pattern),
          eb('subject', 'ilike', pattern),
          eb('recipient_email', 'ilike', pattern),
          eb('recipient_name', 'ilike', pattern),
          eb('template_name', 'ilike', pattern),
        ]),
      );
    }
    if (filters.eventType) query = query.where('event_type', '=', filters.eventType);
    if (filters.recipient) {
      query = query.where('recipient_email', 'ilike', `%${escapeLike(filters.recipient)}%`);
    }
    if (filters.status) query = query.where('status', '=', filters.status);
    if (filters.from) {
      query = query.where(
        sql<boolean>`created_at >= (${filters.from}::date)::timestamp at time zone ${timeZone}`,
      );
    }
    if (filters.to) {
      query = query.where(
        sql<boolean>`created_at < ((${filters.to}::date + 1)::timestamp at time zone ${timeZone})`,
      );
    }
    if (filters.referenceModule) {
      query = query.where('reference_module', '=', filters.referenceModule);
    }
    if (filters.referenceId) query = query.where('reference_id', '=', filters.referenceId);
    return query;
  }

  async list(
    organizationId: string,
    filters: NotificationFilters,
    timeZone: string,
    sort: readonly NotificationSort[],
    page: { limit: number; offset: number },
  ): Promise<{ rows: EmailNotificationRow[]; total: number }> {
    let query = this.filtered(organizationId, filters, timeZone).selectAll();
    for (const item of sort) {
      query = query.orderBy(SORT_COLUMNS[item.field], (ob) =>
        (item.direction === 'desc' ? ob.desc() : ob.asc()).nullsLast(),
      );
    }
    const [rows, count] = await Promise.all([
      query.orderBy('id', 'desc').limit(page.limit).offset(page.offset).execute(),
      this.filtered(organizationId, filters, timeZone)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }

  find(organizationId: string, id: string): Promise<EmailNotificationRow | undefined> {
    return this.db
      .selectFrom('email_notifications')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  attempts(notificationId: string): Promise<EmailDeliveryAttemptRow[]> {
    return this.db
      .selectFrom('email_delivery_attempts')
      .selectAll()
      .where('notification_id', '=', notificationId)
      .orderBy('attempt_number')
      .execute();
  }

  events(notificationId: string): Promise<EmailNotificationEventRow[]> {
    return this.db
      .selectFrom('email_notification_events')
      .selectAll()
      .where('notification_id', '=', notificationId)
      .orderBy('occurred_at')
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  }

  /** Event types that appear in the organization's history (for the filter). */
  async eventTypes(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('email_notifications')
      .select('event_type')
      .distinct()
      .where('organization_id', '=', organizationId)
      .execute();
    return rows.map((row) => row.event_type);
  }

  /** A user's own emails, newest first. Only the columns a student may see. */
  async listForUser(userId: string, page: { limit: number; offset: number }) {
    const own = () =>
      this.db.selectFrom('email_notifications').where('recipient_user_id', '=', userId);
    const [rows, count] = await Promise.all([
      own()
        .select(['id', 'event_type', 'subject', 'status', 'sent_at', 'created_at'])
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      own()
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }
}
