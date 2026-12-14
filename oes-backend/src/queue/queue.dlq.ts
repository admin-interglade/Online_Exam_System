import { type Kysely, sql } from 'kysely';

import type { Database } from '../database/schema.js';

import type { QueueName } from './queue.constants.js';
import type { DeadLetterReason, DeadLetterStatus } from './queue.tables.js';
import type { Delivery } from './queue.types.js';

export interface DeadLetterRecord {
  readonly id: string;
  readonly queue: string;
  readonly messageId: string;
  readonly messageType: string;
  readonly messageVersion: number | null;
  readonly organizationId: string | null;
  readonly correlationId: string | null;
  readonly idempotencyKey: string | null;
  readonly envelope: unknown;
  readonly reason: DeadLetterReason;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly deliveryCount: number;
  readonly firstReceivedAt: Date | null;
  readonly enqueuedAt: Date | null;
  readonly deadLetteredAt: Date;
  readonly status: DeadLetterStatus;
  readonly handledAt: Date | null;
  readonly handledBy: string | null;
  readonly handledReason: string | null;
  readonly replayMessageId: string | null;
}

export interface DeadLetterInput {
  readonly delivery: Delivery;
  readonly reason: DeadLetterReason;
  readonly errorCode: string;
  readonly errorMessage: string;
}

export interface DeadLetterQueueCounts {
  readonly open: number;
  readonly oldestOpenAgeSeconds: number | null;
}

/**
 * The dead-letter queue of every queue, stored in PostgreSQL whatever the broker, so operators
 * can list, inspect, replay and resolve messages in one place, and a dead letter is as durable as
 * the business data. A message is recorded once per queue (`queue + message_id`): a redelivery
 * after the record was written but before the broker acknowledged it changes nothing.
 */
export class DeadLetterStore {
  constructor(private readonly db: Kysely<Database>) {}

  async record(input: DeadLetterInput): Promise<void> {
    const body = input.delivery.body;
    const envelope = isObject(body) ? body : { raw: String(body).slice(0, 10_000) };
    const text = (key: string, max: number): string | null => {
      const value = isObject(body) ? body[key] : undefined;
      return typeof value === 'string' ? value.slice(0, max) : null;
    };
    const version = isObject(body) && Number.isInteger(body.version) ? Number(body.version) : null;
    // The envelope's id, or the broker's when the body is unreadable (both are UUIDs).
    const claimed = text('messageId', 36);
    const messageId =
      claimed !== null && UUID.test(claimed) ? claimed : input.delivery.brokerMessageId;
    const organizationId = UUID.test(text('organizationId', 36) ?? '')
      ? text('organizationId', 36)
      : null;
    await sql`
      insert into queue_dead_letters
        (queue, message_id, message_type, message_version, organization_id, correlation_id,
         idempotency_key, envelope, reason, error_code, error_message, delivery_count,
         first_received_at, enqueued_at)
      values (${input.delivery.queue}, ${messageId},
              ${text('messageType', 100) ?? 'unknown'}, ${version}, ${organizationId},
              ${text('correlationId', 200)}, ${text('idempotencyKey', 300)},
              ${JSON.stringify(envelope)}::jsonb, ${input.reason},
              ${input.errorCode.slice(0, 100)}, ${input.errorMessage.slice(0, 1_000)},
              ${input.delivery.deliveryCount}, ${input.delivery.firstReceivedAt},
              ${input.delivery.enqueuedAt})
      on conflict (queue, message_id) do nothing
    `.execute(this.db);
  }

  async counts(): Promise<ReadonlyMap<string, DeadLetterQueueCounts>> {
    const { rows } = await sql<{ queue: string; open: string; oldest: number | null }>`
      select queue, count(*) as open,
             extract(epoch from now() - min(dead_lettered_at))::float8 as oldest
      from queue_dead_letters where status = 'OPEN'
      group by queue
    `.execute(this.db);
    return new Map(
      rows.map((row) => [
        row.queue,
        {
          open: Number(row.open),
          oldestOpenAgeSeconds: row.oldest === null ? null : Math.round(row.oldest),
        },
      ]),
    );
  }

  /** One organization's dead letters, newest first. */
  async list(filter: {
    organizationId: string;
    queue?: QueueName;
    status?: DeadLetterStatus;
    limit: number;
    offset: number;
  }): Promise<{ items: DeadLetterRecord[]; total: number }> {
    let query = this.db
      .selectFrom('queue_dead_letters')
      .where('organization_id', '=', filter.organizationId);
    if (filter.queue) query = query.where('queue', '=', filter.queue);
    if (filter.status) query = query.where('status', '=', filter.status);
    const [rows, total] = await Promise.all([
      query
        .selectAll()
        .orderBy('dead_lettered_at', 'desc')
        .orderBy('id')
        .limit(filter.limit)
        .offset(filter.offset)
        .execute(),
      query.select((eb) => eb.fn.countAll<string>().as('count')).executeTakeFirstOrThrow(),
    ]);
    return { items: rows.map(toRecord), total: Number(total.count) };
  }

  async find(organizationId: string, id: string): Promise<DeadLetterRecord | undefined> {
    const row = await this.db
      .selectFrom('queue_dead_letters')
      .selectAll()
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .executeTakeFirst();
    return row ? toRecord(row) : undefined;
  }

  /** OPEN → REPLAYED or RESOLVED, once. False when someone else handled it first. */
  async markHandled(
    id: string,
    values: {
      status: 'REPLAYED' | 'RESOLVED';
      by: string;
      reason: string;
      replayMessageId?: string;
    },
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('queue_dead_letters')
      .set({
        status: values.status,
        handled_at: sql<Date>`now()`,
        handled_by: values.by,
        handled_reason: values.reason,
        replay_message_id: values.replayMessageId ?? null,
      })
      .where('id', '=', id)
      .where('status', '=', 'OPEN')
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  /** Undoes a replay claim whose publish failed. */
  async reopen(id: string): Promise<void> {
    await this.db
      .updateTable('queue_dead_letters')
      .set({
        status: 'OPEN',
        handled_at: null,
        handled_by: null,
        handled_reason: null,
        replay_message_id: null,
      })
      .where('id', '=', id)
      .where('status', '=', 'REPLAYED')
      .execute();
  }

  /** Handled dead letters older than `days` are removed; OPEN ones never are. */
  async purgeHandled(days: number): Promise<number> {
    const result = await sql`
      delete from queue_dead_letters
      where status <> 'OPEN' and handled_at < now() - make_interval(days => ${days})
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toRecord(row: {
  id: string;
  queue: string;
  message_id: string;
  message_type: string;
  message_version: number | null;
  organization_id: string | null;
  correlation_id: string | null;
  idempotency_key: string | null;
  envelope: unknown;
  reason: DeadLetterReason;
  error_code: string;
  error_message: string;
  delivery_count: number;
  first_received_at: Date | null;
  enqueued_at: Date | null;
  dead_lettered_at: Date;
  status: DeadLetterStatus;
  handled_at: Date | null;
  handled_by: string | null;
  handled_reason: string | null;
  replay_message_id: string | null;
}): DeadLetterRecord {
  return {
    id: row.id,
    queue: row.queue,
    messageId: row.message_id,
    messageType: row.message_type,
    messageVersion: row.message_version,
    organizationId: row.organization_id,
    correlationId: row.correlation_id,
    idempotencyKey: row.idempotency_key,
    envelope: row.envelope,
    reason: row.reason,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    deliveryCount: row.delivery_count,
    firstReceivedAt: row.first_received_at,
    enqueuedAt: row.enqueued_at,
    deadLetteredAt: row.dead_lettered_at,
    status: row.status,
    handledAt: row.handled_at,
    handledBy: row.handled_by,
    handledReason: row.handled_reason,
    replayMessageId: row.replay_message_id,
  };
}
