import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import {
  DELIVERED_STATUSES,
  type EventSource,
  FAILED_STATUSES,
  type FallbackState,
  type MessageChannel,
  type MessageStatus,
} from './message-notifications.rules.js';
import type {
  MessageDeliveryAttemptRow,
  MessageNotificationEventRow,
  MessageNotificationRow,
  NewMessageNotificationRow,
} from './message-notifications.tables.js';

export interface MessageFilters {
  readonly q?: string | undefined;
  readonly eventType?: string | undefined;
  readonly channel?: MessageChannel | undefined;
  readonly status?: MessageStatus | undefined;
  readonly provider?: string | undefined;
  /** A user id, or digits of the phone number. */
  readonly recipient?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** A message with the status of its fallback email, when there is one. */
export interface MessageWithFallbackRow extends MessageNotificationRow {
  fallback_email_status: string | null;
  fallback_email_reference: string | null;
}

export interface NewStatusEvent {
  readonly notificationId: string;
  readonly from: MessageStatus | null;
  readonly to: MessageStatus;
  readonly source: EventSource;
  readonly detail?: string | null;
  readonly provider?: string | null;
  readonly providerEventId?: string | null;
  readonly occurredAt: Date;
}

export interface SummaryTotalsRow {
  total: number;
  sms_sent: number;
  whatsapp_sent: number;
  delivered: number;
  failed: number;
  pending: number;
  needs_review: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);
const inList = (values: readonly string[]) => sql.join(values.map((value) => sql`${value}`));

const SORT_COLUMNS = { createdAt: 'm.created_at', sentAt: 'm.sent_at' } as const;
export type MessageSortField = keyof typeof SORT_COLUMNS;

const FROM = sql`
  from message_notifications m
  left join email_notifications e on e.id = m.fallback_email_notification_id
`;
const COLUMNS = sql`m.*, e.status as fallback_email_status, e.reference as fallback_email_reference`;

/**
 * Data access of SMS and WhatsApp notifications. Admin reads are scoped to the organization and
 * student reads to the recipient user. Every status change of the delivery job is guarded by the
 * status and attempt number it expects, so a job that lost its claim changes nothing.
 */
export class MessageNotificationsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- queue --------------------------------------------------------------------------------

  /** Inserts a message unless its idempotency key exists. Returns the new row, if any. */
  insert(values: NewMessageNotificationRow): Promise<MessageNotificationRow | undefined> {
    return this.db
      .insertInto('message_notifications')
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
  ): Promise<MessageNotificationRow | undefined> {
    return this.db
      .selectFrom('message_notifications')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('idempotency_key', '=', idempotencyKey)
      .executeTakeFirst();
  }

  /** Records a status change. A provider event already recorded inserts nothing: false. */
  async insertEvent(event: NewStatusEvent): Promise<boolean> {
    const result = await this.db
      .insertInto('message_notification_events')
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
   * Claims the oldest due message for this worker until `lockedUntil`. `FOR UPDATE SKIP LOCKED`
   * lets several instances poll the queue without sending a message twice.
   */
  async claimNext(now: Date, lockedUntil: Date): Promise<MessageNotificationRow | undefined> {
    const { rows } = await sql<MessageNotificationRow>`
      update message_notifications
      set attempts = attempts + 1, locked_until = ${lockedUntil}
      where id = (
        select id from message_notifications
        where status = 'QUEUED' and next_attempt_at <= ${now}
          and (locked_until is null or locked_until < ${now})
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
      .insertInto('message_delivery_attempts')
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

  /** Changes a claimed message. False when this worker no longer holds it. */
  private async fromClaim(
    claim: { id: string; attempts: number },
    values: Record<string, unknown>,
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('message_notifications')
      .set({ ...values, locked_until: null })
      .where('id', '=', claim.id)
      .where('status', '=', 'QUEUED')
      .where('attempts', '=', claim.attempts)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  markSent(
    claim: { id: string; attempts: number },
    values: { provider: string; providerMessageId: string; at: Date; clearPayload: boolean },
  ): Promise<boolean> {
    return this.fromClaim(claim, {
      status: 'SENT',
      provider: values.provider,
      provider_message_id: values.providerMessageId,
      sent_at: values.at,
      failure_code: null,
      failure_reason: null,
      ...(values.clearPayload ? { payload: sql`'{}'::jsonb` } : {}),
    });
  }

  requeue(
    claim: { id: string; attempts: number },
    values: { nextAttemptAt: Date; provider: string; code: string; reason: string },
  ): Promise<boolean> {
    return this.fromClaim(claim, {
      provider: values.provider,
      next_attempt_at: values.nextAttemptAt,
      failure_code: values.code,
      failure_reason: values.reason,
      retry_count: sql`retry_count + 1`,
    });
  }

  markEnded(
    claim: { id: string; attempts: number },
    values: {
      status: 'FAILED' | 'EXPIRED' | 'REJECTED';
      provider: string | null;
      code: string;
      reason: string;
      at: Date;
      clearPayload: boolean;
    },
  ): Promise<boolean> {
    return this.fromClaim(claim, {
      status: values.status,
      ...(values.provider ? { provider: values.provider } : {}),
      failed_at: values.at,
      failure_code: values.code,
      failure_reason: values.reason,
      ...(values.clearPayload ? { payload: sql`'{}'::jsonb` } : {}),
    });
  }

  async setFallback(
    id: string,
    values: { state: FallbackState; emailNotificationId: string | null; detail: string | null },
  ): Promise<void> {
    await this.db
      .updateTable('message_notifications')
      .set({
        fallback_state: values.state,
        fallback_email_notification_id: values.emailNotificationId,
        fallback_detail: values.detail,
      })
      .where('id', '=', id)
      .execute();
  }

  /** Puts a FAILED message back in the queue for one more attempt. False when it is not FAILED. */
  async requeueManually(
    organizationId: string,
    id: string,
    now: Date,
    manualRetryLimit: number,
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('message_notifications')
      .set({
        status: 'QUEUED',
        max_attempts: sql`attempts + 1`,
        manual_retries: sql`manual_retries + 1`,
        next_attempt_at: now,
        queued_at: now,
        locked_until: null,
        failed_at: null,
      })
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .where('status', '=', 'FAILED')
      .where('manual_retries', '<', manualRetryLimit)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  // --- provider callbacks -------------------------------------------------------------------

  /** The message a provider message id belongs to, locked for the status change. */
  findByProviderMessage(
    provider: string,
    providerMessageId: string,
  ): Promise<MessageNotificationRow | undefined> {
    return this.db
      .selectFrom('message_notifications')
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
    status: Exclude<MessageStatus, 'QUEUED' | 'SENT'>,
    at: Date,
    reason: string | null,
  ): Promise<void> {
    const failed = status === 'FAILED' || status === 'EXPIRED' || status === 'REJECTED';
    await this.db
      .updateTable('message_notifications')
      .set({
        status,
        ...(status === 'DELIVERED' ? { delivered_at: at } : {}),
        // A read receipt implies delivery, even when the delivery receipt never came.
        ...(status === 'READ'
          ? { read_at: at, delivered_at: sql<Date>`coalesce(delivered_at, ${at})` }
          : {}),
        ...(failed
          ? {
              failed_at: at,
              failure_code: `provider_${status.toLowerCase()}`,
              failure_reason: reason ?? 'The provider reported that the message was not delivered.',
            }
          : {}),
      })
      .where('id', '=', id)
      .execute();
  }

  /**
   * Ends the messages of one business record that are still waiting (not yet claimed by the
   * delivery job). They become EXPIRED: nothing was sent. Returns the cancelled ids.
   */
  async cancelQueued(
    organizationId: string,
    referenceModule: string,
    referenceId: string,
    now: Date,
  ): Promise<string[]> {
    const rows = await this.db
      .updateTable('message_notifications')
      .set({
        status: 'EXPIRED',
        failed_at: now,
        failure_code: 'cancelled',
        failure_reason: 'Cancelled before sending.',
        locked_until: null,
      })
      .where('organization_id', '=', organizationId)
      .where('reference_module', '=', referenceModule)
      .where('reference_id', '=', referenceId)
      .where('status', '=', 'QUEUED')
      .where((eb) => eb.or([eb('locked_until', 'is', null), eb('locked_until', '<', now)]))
      .returning('id')
      .execute();
    return rows.map((row) => row.id);
  }

  /** Records that a signed callback arrived for these organizations (channel health). */
  async touchWebhook(organizationIds: readonly string[], provider: string, at: Date) {
    for (const organizationId of organizationIds) {
      await this.db
        .insertInto('notification_channel_settings')
        .values({
          organization_id: organizationId,
          last_webhook_at: at,
          last_webhook_provider: provider,
        })
        .onConflict((conflict) =>
          conflict
            .column('organization_id')
            .doUpdateSet({ last_webhook_at: at, last_webhook_provider: provider }),
        )
        .execute();
    }
  }

  // --- history and metrics ------------------------------------------------------------------

  private conditions(
    organizationId: string,
    filters: MessageFilters,
    timeZone: string,
  ): RawBuilder<unknown> {
    const parts: RawBuilder<unknown>[] = [sql`m.organization_id = ${organizationId}`];
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      parts.push(
        sql`(m.reference ilike ${pattern} or m.template_name ilike ${pattern}
          or m.provider_message_id ilike ${pattern} or m.recipient_name ilike ${pattern})`,
      );
    }
    if (filters.eventType) parts.push(sql`m.event_type = ${filters.eventType}`);
    if (filters.channel) parts.push(sql`m.channel = ${filters.channel}`);
    if (filters.status) parts.push(sql`m.status = ${filters.status}`);
    if (filters.provider) parts.push(sql`m.provider = ${filters.provider}`);
    if (filters.recipient) {
      if (UUID.test(filters.recipient)) {
        parts.push(sql`m.recipient_user_id = ${filters.recipient}`);
      } else {
        // Only digits are compared, so "+91 98765" and "98765" find the same numbers.
        const digits = filters.recipient.replace(/\D/g, '');
        parts.push(digits === '' ? sql`false` : sql`m.recipient_phone like ${`%${digits}%`}`);
      }
    }
    if (filters.from) {
      parts.push(sql`m.created_at >= (${filters.from}::date)::timestamp at time zone ${timeZone}`);
    }
    if (filters.to) {
      parts.push(
        sql`m.created_at < ((${filters.to}::date + 1)::timestamp at time zone ${timeZone})`,
      );
    }
    return sql.join(parts, sql` and `);
  }

  async list(
    organizationId: string,
    filters: MessageFilters,
    timeZone: string,
    sort: readonly { field: MessageSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ): Promise<{ rows: MessageWithFallbackRow[]; total: number }> {
    const where = this.conditions(organizationId, filters, timeZone);
    const order = sql.join([
      ...sort.map((item) =>
        sql.raw(
          `${SORT_COLUMNS[item.field]} ${item.direction === 'desc' ? 'desc' : 'asc'} nulls last`,
        ),
      ),
      sql`m.id desc`,
    ]);
    const [rows, count] = await Promise.all([
      sql<MessageWithFallbackRow>`
        select ${COLUMNS} ${FROM} where ${where}
        order by ${order} limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`
        select count(*) as total from message_notifications m where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  async find(organizationId: string, id: string): Promise<MessageWithFallbackRow | undefined> {
    const { rows } = await sql<MessageWithFallbackRow>`
      select ${COLUMNS} ${FROM} where m.organization_id = ${organizationId} and m.id = ${id}
    `.execute(this.db);
    return rows[0];
  }

  attempts(notificationId: string): Promise<MessageDeliveryAttemptRow[]> {
    return this.db
      .selectFrom('message_delivery_attempts')
      .selectAll()
      .where('notification_id', '=', notificationId)
      .orderBy('attempt_number')
      .execute();
  }

  events(notificationId: string): Promise<MessageNotificationEventRow[]> {
    return this.db
      .selectFrom('message_notification_events')
      .selectAll()
      .where('notification_id', '=', notificationId)
      .orderBy('occurred_at')
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  }

  /** Event types and providers that appear in the organization's history (for the filters). */
  async distinctValues(
    organizationId: string,
  ): Promise<{ eventTypes: string[]; providers: string[] }> {
    const [events, providers] = await Promise.all([
      this.db
        .selectFrom('message_notifications')
        .select('event_type')
        .distinct()
        .where('organization_id', '=', organizationId)
        .execute(),
      this.db
        .selectFrom('message_notifications')
        .select('provider')
        .distinct()
        .where('organization_id', '=', organizationId)
        .where('provider', 'is not', null)
        .execute(),
    ]);
    return {
      eventTypes: events.map((row) => row.event_type),
      providers: providers.flatMap((row) => (row.provider === null ? [] : [row.provider])),
    };
  }

  /**
   * Counts for the dashboard, all with the same filters. `needs_review` counts failed messages an
   * administrator could still re-queue: not of a sensitive event, and under the retry limit.
   */
  async summary(
    organizationId: string,
    filters: MessageFilters,
    timeZone: string,
    review: { sensitiveEvents: readonly string[]; manualRetryLimit: number },
  ) {
    const where = this.conditions(organizationId, filters, timeZone);
    const delivered = inList(DELIVERED_STATUSES);
    const failed = inList(FAILED_STATUSES);
    const notSensitive =
      review.sensitiveEvents.length === 0
        ? sql`true`
        : sql`m.event_type not in (${inList(review.sensitiveEvents)})`;
    const counts = sql`
      count(*)::int as total,
      (count(*) filter (where m.sent_at is not null))::int as sent,
      (count(*) filter (where m.status in (${delivered})))::int as delivered,
      (count(*) filter (where m.status in (${failed})))::int as failed,
      (count(*) filter (where m.status = 'QUEUED'))::int as pending
    `;
    const [totals, byChannel, byStatus, daily] = await Promise.all([
      sql<SummaryTotalsRow>`
        select count(*)::int as total,
          (count(*) filter (where m.channel = 'SMS' and m.sent_at is not null))::int as sms_sent,
          (count(*) filter (where m.channel = 'WHATSAPP' and m.sent_at is not null))::int
            as whatsapp_sent,
          (count(*) filter (where m.status in (${delivered})))::int as delivered,
          (count(*) filter (where m.status in (${failed})))::int as failed,
          (count(*) filter (where m.status = 'QUEUED'))::int as pending,
          (count(*) filter (where m.status = 'FAILED'
            and m.manual_retries < ${review.manualRetryLimit} and ${notSensitive}))::int
            as needs_review
        from message_notifications m where ${where}
      `.execute(this.db),
      sql<{
        channel: MessageChannel;
        total: number;
        sent: number;
        delivered: number;
        failed: number;
        pending: number;
      }>`
        select m.channel, ${counts} from message_notifications m where ${where}
        group by m.channel order by m.channel
      `.execute(this.db),
      sql<{ status: MessageStatus; count: number }>`
        select m.status, count(*)::int as count from message_notifications m where ${where}
        group by m.status
      `.execute(this.db),
      sql<{ day: string; total: number; delivered: number; failed: number; pending: number }>`
        select to_char((m.created_at at time zone ${timeZone})::date, 'YYYY-MM-DD') as day,
          count(*)::int as total,
          (count(*) filter (where m.status in (${delivered})))::int as delivered,
          (count(*) filter (where m.status in (${failed})))::int as failed,
          (count(*) filter (where m.status = 'QUEUED'))::int as pending
        from message_notifications m where ${where}
        group by 1 order by 1
      `.execute(this.db),
    ]);
    return {
      totals: totals.rows[0] ?? {
        total: 0,
        sms_sent: 0,
        whatsapp_sent: 0,
        delivered: 0,
        failed: 0,
        pending: 0,
        needs_review: 0,
      },
      byChannel: byChannel.rows,
      byStatus: byStatus.rows,
      daily: daily.rows,
    };
  }

  /**
   * A user's own notifications on every channel, newest first: SMS and WhatsApp messages and
   * emails. Only the columns a student may see.
   */
  async listForUser(
    userId: string,
    filters: {
      channel?: 'SMS' | 'WHATSAPP' | 'EMAIL' | undefined;
      from?: string | undefined;
      to?: string | undefined;
    },
    timeZone: string,
    page: { limit: number; offset: number },
  ) {
    const parts: RawBuilder<unknown>[] = [sql`true`];
    if (filters.channel) parts.push(sql`h.channel = ${filters.channel}`);
    if (filters.from) {
      parts.push(sql`h.created_at >= (${filters.from}::date)::timestamp at time zone ${timeZone}`);
    }
    if (filters.to) {
      parts.push(
        sql`h.created_at < ((${filters.to}::date + 1)::timestamp at time zone ${timeZone})`,
      );
    }
    const where = sql.join(parts, sql` and `);
    const history = sql`(
      select id, event_type, channel::text as channel, recipient_phone as recipient,
        status::text as status, description, sent_at, created_at
      from message_notifications where recipient_user_id = ${userId}
      union all
      select id, event_type, 'EMAIL' as channel, recipient_email as recipient,
        status::text as status, subject as description, sent_at, created_at
      from email_notifications where recipient_user_id = ${userId}
    ) h`;
    const [rows, count] = await Promise.all([
      sql<{
        id: string;
        event_type: string;
        channel: 'SMS' | 'WHATSAPP' | 'EMAIL';
        recipient: string;
        status: string;
        description: string;
        sent_at: Date | null;
        created_at: Date;
      }>`
        select h.* from ${history} where ${where}
        order by h.created_at desc, h.id desc limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`select count(*) as total from ${history} where ${where}`.execute(
        this.db,
      ),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }
}
