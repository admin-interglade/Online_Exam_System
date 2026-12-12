import { type Kysely, sql } from 'kysely';

import type { Database } from '../../database/schema.js';
import type { QueueName } from '../queue.constants.js';
import type { BrokerQueueStats, Delivery, QueueBroker, QueueEnvelope } from '../queue.types.js';

/**
 * The PostgreSQL broker (QUEUE_PROVIDER=postgres): messages are rows of `queue_messages`,
 * received with FOR UPDATE SKIP LOCKED and hidden by `locked_until` (the visibility timeout).
 * Durable, transactional and already operated; the right choice until measured load says a
 * dedicated broker is needed (docs/message-queue.md "Choosing the provider").
 *
 * A receipt (`handle`) is `<id>:<delivery count>`: a handler whose message was redelivered (its
 * visibility expired) can no longer acknowledge, retry or extend the newer delivery.
 */
export class PostgresQueueBroker implements QueueBroker {
  readonly provider = 'postgres' as const;

  constructor(private readonly db: Kysely<Database>) {}

  async publish(
    queue: QueueName,
    message: QueueEnvelope,
    options: { delayMs?: number } = {},
  ): Promise<void> {
    const delaySeconds = Math.max(0, options.delayMs ?? 0) / 1000;
    // The message id is the outbox event id: publishing the same event twice stores it once.
    await sql`
      insert into queue_messages (id, queue, envelope, available_at)
      values (${message.messageId}, ${queue}, ${JSON.stringify(message)}::jsonb,
              now() + make_interval(secs => ${delaySeconds}))
      on conflict (id) do nothing
    `.execute(this.db);
  }

  async receive(queue: QueueName, max: number, visibilityMs: number): Promise<Delivery[]> {
    if (max <= 0) return [];
    const { rows } = await sql<{
      id: string;
      envelope: unknown;
      delivery_count: number;
      first_received_at: Date;
      enqueued_at: Date;
    }>`
      update queue_messages m
      set locked_until = now() + make_interval(secs => ${visibilityMs / 1000}),
          delivery_count = m.delivery_count + 1,
          first_received_at = coalesce(m.first_received_at, now())
      where m.id in (
        select id from queue_messages
        where queue = ${queue} and available_at <= now()
          and (locked_until is null or locked_until < now())
        order by available_at, enqueued_at
        limit ${max}
        for update skip locked
      )
      returning m.id, m.envelope, m.delivery_count, m.first_received_at, m.enqueued_at
    `.execute(this.db);
    return rows.map((row) => ({
      queue,
      body: row.envelope,
      brokerMessageId: row.id,
      handle: `${row.id}:${String(row.delivery_count)}`,
      deliveryCount: row.delivery_count,
      firstReceivedAt: row.first_received_at,
      enqueuedAt: row.enqueued_at,
    }));
  }

  async ack(delivery: Delivery): Promise<void> {
    const { id, count } = parseHandle(delivery.handle);
    await sql`delete from queue_messages where id = ${id} and delivery_count = ${count}`.execute(
      this.db,
    );
  }

  async retry(delivery: Delivery, delayMs: number, error: string): Promise<void> {
    const { id, count } = parseHandle(delivery.handle);
    await sql`
      update queue_messages
      set available_at = now() + make_interval(secs => ${Math.max(0, delayMs) / 1000}),
          locked_until = null, last_error = ${error.slice(0, 500)}
      where id = ${id} and delivery_count = ${count}
    `.execute(this.db);
  }

  async extend(delivery: Delivery, visibilityMs: number): Promise<void> {
    const { id, count } = parseHandle(delivery.handle);
    await sql`
      update queue_messages
      set locked_until = now() + make_interval(secs => ${visibilityMs / 1000})
      where id = ${id} and delivery_count = ${count}
    `.execute(this.db);
  }

  async stats(queue: QueueName): Promise<BrokerQueueStats> {
    const { rows } = await sql<{
      ready: string;
      in_flight: string;
      delayed: string;
      oldest: number | null;
    }>`
      select
        count(*) filter (where available_at <= now()
          and (locked_until is null or locked_until < now())) as ready,
        count(*) filter (where locked_until >= now()) as in_flight,
        count(*) filter (where available_at > now()
          and (locked_until is null or locked_until < now())) as delayed,
        extract(epoch from now() - min(enqueued_at))::float8 as oldest
      from queue_messages where queue = ${queue}
    `.execute(this.db);
    const row = rows[0];
    return {
      ready: Number(row?.ready ?? 0),
      inFlight: Number(row?.in_flight ?? 0),
      delayed: Number(row?.delayed ?? 0),
      oldestAgeSeconds:
        row?.oldest === null || row?.oldest === undefined ? null : Math.round(row.oldest),
    };
  }

  async ping(): Promise<void> {
    await sql`select 1 from queue_messages limit 1`.execute(this.db);
  }

  async close(): Promise<void> {
    // The database pool is closed by its owner.
  }
}

function parseHandle(handle: string): { id: string; count: number } {
  const separator = handle.lastIndexOf(':');
  return { id: handle.slice(0, separator), count: Number(handle.slice(separator + 1)) };
}
