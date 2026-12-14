import { type Kysely, sql } from 'kysely';

/**
 * Correlation ids through the queue (docs/structured-logging-api.md).
 *
 * - `outbox_events.request_id`: the HTTP request that wrote the event (the correlation id column
 *   already exists). Both ride in the message envelope to the worker.
 * - `queue_outbox_wake()` (the trigger on the job tables) now stamps the events it writes with the
 *   correlation and request ids of the transaction. The application sets them with
 *   `set_config('oes.correlation_id' / 'oes.request_id', ..., true)` at the start of every
 *   transaction that runs inside an operation (see `database/transaction-correlation.ts`), so a job
 *   created by the exam submission still carries the browser's correlation id when the worker picks
 *   it up. Without a setting the columns stay null, exactly as before.
 * - Permission `logging:manage` (Portal Admin), mirrored in the permission matrix: read and
 *   temporarily change the runtime log level.
 */
const PERMISSION = 'logging:manage';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table outbox_events add column request_id text`.execute(db);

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

  await sql`
    insert into permissions (code, description)
    values (${PERMISSION}, 'Read and temporarily change the runtime log level (audited)')
  `.execute(db);
  await sql`
    insert into role_permissions (role_code, permission_code) values ('PORTAL_ADMIN', ${PERMISSION})
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from role_permissions where permission_code = ${PERMISSION}`.execute(db);
  await sql`delete from permissions where code = ${PERMISSION}`.execute(db);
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
         payload, available_at)
      values (
        (next_row ->> 'organization_id')::uuid,
        tg_argv[0],
        'job.available',
        1,
        tg_table_name || ':' || (next_row ->> 'id') || ':' || txid_current()::text,
        'db-trigger:' || tg_table_name,
        jsonb_build_object('source', tg_table_name, 'jobId', next_row ->> 'id'),
        greatest(coalesce(due, now()), now())
      )
      on conflict (idempotency_key) do nothing;
      return null;
    end
    $$
  `.execute(db);
  await sql`alter table outbox_events drop column request_id`.execute(db);
}
