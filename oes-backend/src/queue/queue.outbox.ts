import { type Kysely, sql } from 'kysely';
import type { Logger } from 'pino';

import type { BackgroundJob } from '../common/jobs/polling-worker.js';
import type { Database } from '../database/schema.js';
import type { DbExecutor } from '../database/transaction.js';
import {
  getCorrelationId,
  getRequestId,
  runWithCorrelation,
} from '../observability/request-context.js';
import { injectTraceContext } from '../observability/tracing.js';

import { isQueueName, type QueueName } from './queue.constants.js';
import { buildEnvelope, type QueuePublisher } from './queue.publisher.js';

export interface OutboxEventInput {
  readonly queue: QueueName;
  readonly messageType: string;
  readonly version: number;
  readonly source: string;
  /** One per business event: a second insert with the same key is ignored. */
  readonly idempotencyKey: string;
  readonly organizationId: string | null;
  readonly payload: Record<string, unknown>;
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly traceparent?: string;
  readonly tracestate?: string;
  /** Publish no earlier than this (default: now). */
  readonly availableAt?: Date;
}

/**
 * Records an event to publish, inside the caller's transaction: it is published only if that
 * transaction commits, and always if it does. Returns false when the idempotency key was already
 * recorded. (The job tables get theirs from a trigger, migration 202612180001.)
 */
export async function addOutboxEvent(trx: DbExecutor, event: OutboxEventInput): Promise<boolean> {
  const trace = injectTraceContext();
  const result = await sql`
    insert into outbox_events
      (organization_id, queue, message_type, message_version, idempotency_key, correlation_id,
       request_id, source, payload, available_at, traceparent, tracestate)
    values (${event.organizationId}, ${event.queue}, ${event.messageType}, ${event.version},
            ${event.idempotencyKey}, ${event.correlationId ?? getCorrelationId() ?? null},
            ${event.requestId ?? getRequestId() ?? null}, ${event.source},
            ${JSON.stringify(event.payload)}::jsonb, ${event.availableAt ?? sql`now()`},
            ${event.traceparent ?? trace.traceparent ?? null}, ${event.tracestate ?? trace.tracestate ?? null})
    on conflict (idempotency_key) do nothing
  `.execute(trx);
  return Number(result.numAffectedRows ?? 0) > 0;
}

interface ClaimedEvent {
  id: string;
  organization_id: string | null;
  queue: string;
  message_type: string;
  message_version: number;
  idempotency_key: string;
  correlation_id: string | null;
  request_id: string | null;
  traceparent: string | null;
  tracestate: string | null;
  source: string;
  payload: Record<string, unknown>;
  occurred_at: Date;
  attempts: number;
}

/** How long a relay owns the events it claimed before another relay may take them. */
const CLAIM_SECONDS = 30;
/** A failed publish waits 2^attempts seconds, at most this. */
const MAX_RETRY_SECONDS = 60;
const PUBLISH_PARALLELISM = 8;

/**
 * The outbox relay: claims due events (FOR UPDATE SKIP LOCKED, so several relays share the work),
 * publishes each, and marks it PUBLISHED only after the broker accepted it. A crash in between
 * publishes the event again with the same message id: the PostgreSQL broker stores it once, and
 * consumers are idempotent for SQS's at-least-once delivery. A failed publish is retried with
 * backoff, indefinitely: the outbox age alert reports a broker that stays unavailable.
 */
export class OutboxRelay implements BackgroundJob {
  readonly name = 'queue-outbox-relay';

  constructor(
    private readonly db: Kysely<Database>,
    private readonly publisher: QueuePublisher,
    private readonly logger: Logger,
    private readonly batchSize: number,
  ) {}

  async runOnce(): Promise<boolean> {
    const { rows } = await sql<ClaimedEvent>`
      update outbox_events e
      set locked_until = now() + make_interval(secs => ${CLAIM_SECONDS}), attempts = e.attempts + 1
      where e.id in (
        select id from outbox_events
        where status = 'PENDING' and available_at <= now()
          and (locked_until is null or locked_until < now())
        order by available_at
        limit ${this.batchSize}
        for update skip locked
      )
      returning e.id, e.organization_id, e.queue, e.message_type, e.message_version,
                e.idempotency_key, e.correlation_id, e.request_id, e.traceparent, e.tracestate, e.source, e.payload, e.occurred_at,
                e.attempts
    `.execute(this.db);
    if (rows.length === 0) return false;

    const published: string[] = [];
    let next = 0;
    const lane = async () => {
      for (;;) {
        const event = rows[next];
        next += 1;
        if (!event) return;
        // The relay works for the operation that wrote the event: its lines carry that id.
        await runWithCorrelation(
          {
            correlationId: event.correlation_id,
            requestId: event.request_id,
            service: 'outbox-relay',
          },
          async () => {
            try {
              await this.publish(event);
              published.push(event.id);
            } catch (error: unknown) {
              await this.failed(event, error);
            }
          },
        );
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PUBLISH_PARALLELISM, rows.length) }, () => lane()),
    );

    if (published.length > 0) {
      await sql`
        update outbox_events
        set status = 'PUBLISHED', published_at = now(), locked_until = null, last_error = null
        where id = any(${published}::uuid[])
      `.execute(this.db);
    }
    return rows.length === this.batchSize;
  }

  private async publish(event: ClaimedEvent): Promise<void> {
    if (!isQueueName(event.queue)) {
      throw new Error(`Unknown queue "${event.queue.slice(0, 60)}".`);
    }
    await this.publisher.publish(
      event.queue,
      buildEnvelope({
        // The event id is the message id, so a second publish of the same event is recognizable.
        messageId: event.id,
        messageType: event.message_type,
        version: event.message_version,
        source: event.source,
        idempotencyKey: event.idempotency_key,
        organizationId: event.organization_id,
        payload: event.payload,
        occurredAt: event.occurred_at,
        ...(event.correlation_id ? { correlationId: event.correlation_id } : {}),
        ...(event.request_id ? { requestId: event.request_id } : {}),
        ...(event.traceparent ? { traceparent: event.traceparent } : {}),
        ...(event.tracestate ? { tracestate: event.tracestate } : {}),
      }),
    );
  }

  private async failed(event: ClaimedEvent, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : 'publish failed';
    const delaySeconds = Math.min(MAX_RETRY_SECONDS, 2 ** Math.min(event.attempts, 6));
    if (event.attempts === 1 || event.attempts % 10 === 0) {
      this.logger.error(
        { err: error, outboxEventId: event.id, queue: event.queue, attempts: event.attempts },
        'outbox event could not be published',
      );
    }
    await sql`
      update outbox_events
      set locked_until = null, last_error = ${message.slice(0, 500)},
          available_at = now() + make_interval(secs => ${delaySeconds})
      where id = ${event.id}
    `.execute(this.db);
  }
}

export interface OutboxStats {
  readonly pending: number;
  readonly due: number;
  readonly oldestDueAgeSeconds: number | null;
}

export async function outboxStats(db: Kysely<Database>): Promise<OutboxStats> {
  const { rows } = await sql<{ pending: string; due: string; oldest: number | null }>`
    select count(*) as pending,
           count(*) filter (where available_at <= now()) as due,
           extract(epoch from now() - min(available_at) filter (where available_at <= now()))::float8
             as oldest
    from outbox_events where status = 'PENDING'
  `.execute(db);
  const row = rows[0];
  return {
    pending: Number(row?.pending ?? 0),
    due: Number(row?.due ?? 0),
    oldestDueAgeSeconds:
      row?.oldest === null || row?.oldest === undefined ? null : Math.round(row.oldest),
  };
}

/**
 * Runs `work` once per (consumer, idempotency key), in one transaction with the processed-message
 * record: either both commit or neither does. For consumers whose effect is not idempotent by
 * itself. Resolves `{ applied: false }` for a duplicate.
 */
export async function processOnce<T>(
  db: Kysely<Database>,
  record: { consumer: string; idempotencyKey: string; messageId: string },
  work: (trx: DbExecutor) => Promise<T>,
): Promise<{ applied: true; result: T } | { applied: false }> {
  return db.transaction().execute(async (trx) => {
    const inserted = await sql`
      insert into queue_processed_messages (consumer, idempotency_key, message_id)
      values (${record.consumer}, ${record.idempotencyKey}, ${record.messageId})
      on conflict (consumer, idempotency_key) do nothing
    `.execute(trx);
    if (Number(inserted.numAffectedRows ?? 0) === 0) return { applied: false as const };
    return { applied: true as const, result: await work(trx) };
  });
}
