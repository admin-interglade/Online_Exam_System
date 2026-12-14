import { type Kysely, sql } from 'kysely';

/**
 * Browser activity monitoring (docs/exam-runner-api.md, "POST /proctor-events"):
 * - New browser event types: RIGHT_CLICK, KEYBOARD_SHORTCUT, WINDOW_RESIZE, PAGE_RELOAD and
 *   MULTIPLE_DISPLAYS (copy, cut and paste stay COPY_PASTE with `details.action`).
 * - `client_event_id`: the id the browser gives an event, unique per attempt, so a retried or
 *   replayed (offline-buffered) event is stored once.
 * - `client_occurred_at`: the time the browser claimed, unclamped. `occurred_at` stays the clamped
 *   time used for ordering; `created_at` is the server's receipt time.
 */
const BASE_TYPES = `'TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY_PASTE',
  'NO_FACE', 'MULTIPLE_FACES', 'CAMERA_DENIED', 'CAMERA_LOST', 'NETWORK_LOST', 'OTHER',
  'NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED', 'EXAM_RESUMED', 'SESSION_STARTED',
  'SESSION_ENDED'`;
const NEW_TYPES = `'RIGHT_CLICK', 'KEYBOARD_SHORTCUT', 'WINDOW_RESIZE', 'PAGE_RELOAD',
  'MULTIPLE_DISPLAYS'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in (${sql.raw(BASE_TYPES)}, ${sql.raw(NEW_TYPES)}))
  `.execute(db);
  await sql`
    alter table proctoring_events
      add column client_event_id varchar(64),
      add column client_occurred_at timestamptz
  `.execute(db);
  await sql`
    create unique index ux_proctoring_events_client_event
      on proctoring_events (attempt_id, client_event_id) where client_event_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index ux_proctoring_events_client_event`.execute(db);
  await sql`
    alter table proctoring_events drop column client_occurred_at, drop column client_event_id
  `.execute(db);
  await sql`delete from proctoring_events where event_type in (${sql.raw(NEW_TYPES)})`.execute(db);
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in (${sql.raw(BASE_TYPES)}))
  `.execute(db);
}
