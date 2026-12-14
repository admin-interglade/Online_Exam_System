import type { ColumnType, Generated } from 'kysely';

/** Tables of the message queue (migration 202612180001, docs/message-queue.md). */

type Json<T> = ColumnType<T, string, string>;

export type OutboxStatus = 'PENDING' | 'PUBLISHED';

/** Events waiting to be published; written in the same transaction as the business change. */
export interface OutboxEventsTable {
  id: Generated<string>;
  organization_id: string | null;
  queue: string;
  message_type: string;
  message_version: Generated<number>;
  idempotency_key: string;
  correlation_id: string | null;
  source: string;
  payload: Json<Record<string, unknown>>;
  occurred_at: Generated<Date>;
  available_at: Generated<Date>;
  status: Generated<OutboxStatus>;
  attempts: Generated<number>;
  locked_until: Date | null;
  published_at: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
}

/** The PostgreSQL broker's messages (QUEUE_PROVIDER=postgres). */
export interface QueueMessagesTable {
  id: string;
  queue: string;
  envelope: Json<Record<string, unknown>>;
  available_at: Generated<Date>;
  locked_until: Date | null;
  delivery_count: Generated<number>;
  first_received_at: Date | null;
  last_error: string | null;
  enqueued_at: Generated<Date>;
}

export type DeadLetterStatus = 'OPEN' | 'REPLAYED' | 'RESOLVED';
export type DeadLetterReason = 'PERMANENT' | 'RETRIES_EXHAUSTED';

/** Dead letters of every queue and provider, kept until an operator replays or resolves them. */
export interface QueueDeadLettersTable {
  id: Generated<string>;
  queue: string;
  message_id: string;
  message_type: string;
  message_version: number | null;
  organization_id: string | null;
  correlation_id: string | null;
  idempotency_key: string | null;
  envelope: Json<unknown>;
  reason: DeadLetterReason;
  error_code: string;
  error_message: string;
  delivery_count: number;
  first_received_at: Date | null;
  enqueued_at: Date | null;
  dead_lettered_at: Generated<Date>;
  status: Generated<DeadLetterStatus>;
  handled_at: Date | null;
  handled_by: string | null;
  handled_reason: string | null;
  replay_message_id: string | null;
}

/** Messages a consumer has applied, for consumers whose effect is not naturally idempotent. */
export interface QueueProcessedMessagesTable {
  consumer: string;
  idempotency_key: string;
  message_id: string;
  processed_at: Generated<Date>;
}

declare module '../database/schema.js' {
  interface Database {
    outbox_events: OutboxEventsTable;
    queue_messages: QueueMessagesTable;
    queue_dead_letters: QueueDeadLettersTable;
    queue_processed_messages: QueueProcessedMessagesTable;
  }
}
