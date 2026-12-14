import { type Kysely, sql } from 'kysely';

/**
 * Trace context in the queue (docs/apm-tracing-metrics-api.md, decision 3).
 *
 * - `outbox_events.traceparent` / `tracestate`: the W3C Trace Context of the span that recorded the
 *   event, so the relay can put it into the message and the worker's span links back to the request
 *   that caused the work.
 * - `queue_outbox_wake()` (the trigger on the job tables) also copies `oes.traceparent` /
 *   `oes.tracestate`, which the application sets at the start of every transaction (see
 *   `database/transaction-correlation.ts`), exactly as it does for the correlation id.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table outbox_events add column traceparent text, add column tracestate text`.execute(
    db,
  );
  await sql`
    create or replace function queue_outbox_wake() returns trigger language plpgsql as $$
    declare
      ready_statuses text[] := string_to_array(tg_argv[1], ',');
      due_column text := nullif(tg_argv[2], '');
      next_row jsonb := to_jsonb(new);
      previous_row jsonb;
      due timestamptz;
    begin
      if not ((next_row ->> 'status') = any (ready_statuses)) then
        return null;
      end if;
      if tg_op = 'UPDATE' then
        previous_row := to_jsonb(old);
        if (previous_row ->> 'status') = (next_row ->> 'status')
          and (due_column is null
            or (previous_row ->> due_column) is not distinct from (next_row ->> due_column)) then
          return null;
        end if;
      end if;
      if due_column is not null then
        due := (next_row ->> due_column)::timestamptz;
      end if;
      insert into outbox_events
        (organization_id, queue, message_type, message_version, idempotency_key, source,
         payload, available_at, correlation_id, request_id, traceparent, tracestate)
      values (
        (next_row ->> 'organization_id')::uuid,
        tg_argv[0],
        'job.available',
        1,
        tg_table_name || ':' || (next_row ->> 'id') || ':' || txid_current()::text,
        'db-trigger:' || tg_table_name,
        jsonb_build_object('source', tg_table_name, 'jobId', next_row ->> 'id'),
        greatest(coalesce(due, now()), now()),
        left(nullif(current_setting('oes.correlation_id', true), ''), 200),
        left(nullif(current_setting('oes.request_id', true), ''), 200),
        left(nullif(current_setting('oes.traceparent', true), ''), 100),
        left(nullif(current_setting('oes.tracestate', true), ''), 500)
      )
      on conflict (idempotency_key) do nothing;
      return null;
    end
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function queue_outbox_wake() returns trigger language plpgsql as $$
    declare
      ready_statuses text[] := string_to_array(tg_argv[1], ',');
      due_column text := nullif(tg_argv[2], '');
      next_row jsonb := to_jsonb(new);
      previous_row jsonb;
      due timestamptz;
    begin
      if not ((next_row ->> 'status') = any (ready_statuses)) then
        return null;
      end if;
      if tg_op = 'UPDATE' then
        previous_row := to_jsonb(old);
        if (previous_row ->> 'status') = (next_row ->> 'status')
          and (due_column is null
            or (previous_row ->> due_column) is not distinct from (next_row ->> due_column)) then
          return null;
        end if;
      end if;
      if due_column is not null then
        due := (next_row ->> due_column)::timestamptz;
      end if;
      insert into outbox_events
        (organization_id, queue, message_type, message_version, idempotency_key, source,
         payload, available_at, correlation_id, request_id)
      values (
        (next_row ->> 'organization_id')::uuid,
        tg_argv[0],
        'job.available',
        1,
        tg_table_name || ':' || (next_row ->> 'id') || ':' || txid_current()::text,
        'db-trigger:' || tg_table_name,
        jsonb_build_object('source', tg_table_name, 'jobId', next_row ->> 'id'),
        greatest(coalesce(due, now()), now()),
        left(nullif(current_setting('oes.correlation_id', true), ''), 200),
        left(nullif(current_setting('oes.request_id', true), ''), 200)
      )
      on conflict (idempotency_key) do nothing;
      return null;
    end
    $$
  `.execute(db);
  await sql`alter table outbox_events drop column tracestate, drop column traceparent`.execute(db);
}
