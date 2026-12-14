import { type Kysely, sql } from 'kysely';

/**
 * The proctoring event log (docs/proctoring-events-api.md):
 * - `proctoring_events` gains the context a reviewer needs: the student (copied from the attempt
 *   on insert), the question and section on screen, the browser's snapshot id when the event
 *   took one (`client_snapshot_ref`, matched to `proctoring_snapshots.client_snapshot_id` at read
 *   time, so the event and the upload may arrive in either order), where it came from (`source`:
 *   CLIENT for browser reports, SERVER for detections and session events), the request's IP,
 *   user agent and correlation id, and the device details the browser gave (2 KB at most).
 * - The log is append-only: a trigger refuses UPDATE and TRUNCATE always, and DELETE unless the
 *   transaction set `oes.proctoring_purge` to 'on' (only the retention job does). An attempt or
 *   organization with events can therefore not be deleted either.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table proctoring_events
      add column student_id uuid,
      add column question_id uuid,
      add column section_position smallint,
      add column client_snapshot_ref varchar(64),
      add column source text not null default 'CLIENT',
      add column client_ip varchar(64),
      -- Also added by 202612190001_exam_single_session (same type): keep one column.
      add column if not exists user_agent varchar(512),
      add column correlation_id varchar(128),
      add column device jsonb not null default '{}'::jsonb,
      add constraint ck_proctoring_events_source check (source in ('CLIENT', 'SERVER')),
      add constraint ck_proctoring_events_section check (section_position is null or section_position >= 1),
      add constraint ck_proctoring_events_device check (
        jsonb_typeof(device) = 'object' and pg_column_size(device) <= 2048)
  `.execute(db);
  // Detections and session events were written by the server.
  await sql`
    update proctoring_events set source = 'SERVER'
    where event_type in ('NO_FACE', 'MULTIPLE_FACES', 'FACE_TURNED_AWAY', 'FACE_MISMATCH',
      'EXAM_RESUMED', 'SESSION_STARTED', 'SESSION_ENDED')
  `.execute(db);
  await sql`
    update proctoring_events e set student_id = a.student_id
    from exam_attempts a where a.id = e.attempt_id
  `.execute(db);
  await sql`alter table proctoring_events alter column student_id set not null`.execute(db);
  await sql`
    create index ix_proctoring_events_student_occurred_at
      on proctoring_events (student_id, occurred_at)
  `.execute(db);

  await sql`
    create or replace function reject_proctoring_event_change() returns trigger
    language plpgsql as $$
    begin
      if tg_op = 'DELETE' and current_setting('oes.proctoring_purge', true) = 'on' then
        return old;
      end if;
      raise exception 'proctoring_events is append-only' using errcode = 'insufficient_privilege';
    end;
    $$
  `.execute(db);
  await sql`
    create trigger trg_proctoring_events_append_only before update or delete on proctoring_events
    for each row execute function reject_proctoring_event_change()
  `.execute(db);
  await sql`
    create trigger trg_proctoring_events_no_truncate before truncate on proctoring_events
    for each statement execute function reject_proctoring_event_change()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger trg_proctoring_events_no_truncate on proctoring_events`.execute(db);
  await sql`drop trigger trg_proctoring_events_append_only on proctoring_events`.execute(db);
  await sql`drop function reject_proctoring_event_change()`.execute(db);
  await sql`drop index ix_proctoring_events_student_occurred_at`.execute(db);
  await sql`
    alter table proctoring_events
      drop constraint ck_proctoring_events_device,
      drop constraint ck_proctoring_events_section,
      drop constraint ck_proctoring_events_source,
      drop column device,
      drop column correlation_id,
      drop column client_ip,
      drop column source,
      drop column client_snapshot_ref,
      drop column section_position,
      drop column question_id,
      drop column student_id
  `.execute(db);
}
