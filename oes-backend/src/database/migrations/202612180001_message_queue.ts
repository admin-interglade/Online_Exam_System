import { type Kysely, sql } from 'kysely';

/**
 * Message queue (docs/message-queue.md, ADR 0024). Additive only: instances of the previous
 * release keep polling their job tables as before during a rolling deployment.
 *
 * - `outbox_events`: the transactional outbox. A row is written in the same transaction as the
 *   business change and published by the relay after commit; it is marked PUBLISHED only once the
 *   broker has accepted the message.
 * - `queue_messages`: the PostgreSQL broker's storage (QUEUE_PROVIDER=postgres). Unused with SQS.
 * - `queue_dead_letters`: the dead-letter queue of every queue, whatever the provider, with the
 *   diagnostics an operator needs. Rows are never deleted while OPEN; replay and resolve are
 *   audited.
 * - `queue_processed_messages`: processed-message records for idempotent consumers.
 * - `queue_outbox_wake()`: a trigger on each job table. When a row becomes ready (inserted or moved
 *   to a ready status, or its retry time changes) it writes a `job.available` outbox event in the
 *   same transaction, so no code path that queues work can forget the message. Arguments: queue,
 *   ready statuses (comma-separated), and the column holding the due time ('' = now).
 * - Permissions `queues:read` and `queues:manage` (Organization Admin), mirrored in
 *   `src/modules/auth/permission-matrix.ts`.
 */
const WAKE_TRIGGERS = [
  ['exam_evaluation_jobs', 'exam.evaluation', 'QUEUED,RETRYING', 'run_after'],
  ['email_notifications', 'notifications', 'QUEUED', 'next_attempt_at'],
  ['message_notifications', 'notifications', 'QUEUED', 'next_attempt_at'],
  ['bulk_student_uploads', 'bulk.uploads', 'QUEUED', ''],
  ['school_report_exports', 'reports', 'PENDING', ''],
  ['financial_report_exports', 'reports', 'QUEUED', ''],
  ['school_performance_exports', 'reports', 'PENDING', ''],
] as const;

const PERMISSIONS = [
  ['queues:read', 'View queue depth, consumers and dead-lettered messages', ['ORGANIZATION_ADMIN']],
  ['queues:manage', 'Replay or resolve dead-lettered messages', ['ORGANIZATION_ADMIN']],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table outbox_events (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid,
      queue text not null,
      message_type text not null,
      message_version integer not null default 1,
      idempotency_key text not null,
      correlation_id text,
      source text not null,
      payload jsonb not null,
      occurred_at timestamptz not null default now(),
      available_at timestamptz not null default now(),
      status text not null default 'PENDING',
      attempts integer not null default 0,
      locked_until timestamptz,
      published_at timestamptz,
      last_error text,
      created_at timestamptz not null default now(),
      constraint ck_outbox_events_status check (status in ('PENDING', 'PUBLISHED')),
      constraint uq_outbox_events_idempotency_key unique (idempotency_key)
    )
  `.execute(db);
  await sql`
    create index ix_outbox_events_pending on outbox_events (available_at) where status = 'PENDING'
  `.execute(db);
  await sql`
    create index ix_outbox_events_published on outbox_events (published_at)
    where status = 'PUBLISHED'
  `.execute(db);

  await sql`
    create table queue_messages (
      id uuid primary key,
      queue text not null,
      envelope jsonb not null,
      available_at timestamptz not null default now(),
      locked_until timestamptz,
      delivery_count integer not null default 0,
      first_received_at timestamptz,
      last_error text,
      enqueued_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index ix_queue_messages_ready on queue_messages (queue, available_at)`.execute(
    db,
  );

  await sql`
    create table queue_dead_letters (
      id uuid primary key default gen_random_uuid(),
      queue text not null,
      message_id uuid not null,
      message_type text not null,
      message_version integer,
      organization_id uuid,
      correlation_id text,
      idempotency_key text,
      envelope jsonb not null,
      reason text not null,
      error_code text not null,
      error_message text not null,
      delivery_count integer not null,
      first_received_at timestamptz,
      enqueued_at timestamptz,
      dead_lettered_at timestamptz not null default now(),
      status text not null default 'OPEN',
      handled_at timestamptz,
      handled_by uuid references users (id) on delete set null,
      handled_reason text,
      replay_message_id uuid,
      constraint ck_queue_dead_letters_reason check (reason in ('PERMANENT', 'RETRIES_EXHAUSTED')),
      constraint ck_queue_dead_letters_status check (status in ('OPEN', 'REPLAYED', 'RESOLVED')),
      constraint uq_queue_dead_letters_message unique (queue, message_id)
    )
  `.execute(db);
  await sql`
    create index ix_queue_dead_letters_open on queue_dead_letters (queue, dead_lettered_at)
    where status = 'OPEN'
  `.execute(db);
  await sql`
    create index ix_queue_dead_letters_organization
    on queue_dead_letters (organization_id, status, dead_lettered_at desc)
  `.execute(db);

  await sql`
    create table queue_processed_messages (
      consumer text not null,
      idempotency_key text not null,
      message_id uuid not null,
      processed_at timestamptz not null default now(),
      primary key (consumer, idempotency_key)
    )
  `.execute(db);
  await sql`
    create index ix_queue_processed_messages_processed_at on queue_processed_messages (processed_at)
  `.execute(db);

  await sql`
    create function queue_outbox_wake() returns trigger language plpgsql as $$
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

  for (const [table, queue, statuses, dueColumn] of WAKE_TRIGGERS) {
    const columns = dueColumn ? sql.raw(`status, ${dueColumn}`) : sql.raw('status');
    await sql`
      create trigger ${sql.raw(`trg_${table}_queue_wake`)}
      after insert or update of ${columns} on ${sql.table(table)}
      for each row execute function queue_outbox_wake(${sql.lit(queue)}, ${sql.lit(statuses)}, ${sql.lit(dueColumn)})
    `.execute(db);
  }

  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  for (const [table] of WAKE_TRIGGERS) {
    await sql`drop trigger if exists ${sql.raw(`trg_${table}_queue_wake`)} on ${sql.table(table)}`.execute(
      db,
    );
  }
  await sql`drop function if exists queue_outbox_wake()`.execute(db);
  await sql`drop table if exists queue_processed_messages`.execute(db);
  await sql`drop table if exists queue_dead_letters`.execute(db);
  await sql`drop table if exists queue_messages`.execute(db);
  await sql`drop table if exists outbox_events`.execute(db);
}
