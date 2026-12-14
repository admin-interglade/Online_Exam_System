import { type Kysely, sql } from 'kysely';

/**
 * Webcam and audio monitoring (docs/exam-monitoring-api.md):
 * - `proctoring_snapshots` gains what the upload and its analysis need: the browser's snapshot id
 *   (unique per attempt, so a retried upload is stored once), the client's capture time, why it
 *   was taken (PERIODIC or VIOLATION, and which event), the analysis status (RECEIVED ->
 *   ANALYZED | FAILED) with its provider, face confidence, turned-away flag and face-match score,
 *   and what an on-device detector reported.
 * - `proctoring_events` gains `confidence` (0 to 1, for detections) and the types
 *   FACE_TURNED_AWAY, FACE_MISMATCH (both written by the server from a snapshot) and
 *   AUDIO_ACTIVITY (reported by the browser).
 */
const EVENT_TYPES = `'TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY_PASTE',
  'NO_FACE', 'MULTIPLE_FACES', 'CAMERA_DENIED', 'CAMERA_LOST', 'NETWORK_LOST', 'OTHER',
  'NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED', 'EXAM_RESUMED', 'SESSION_STARTED',
  'SESSION_ENDED', 'RIGHT_CLICK', 'KEYBOARD_SHORTCUT', 'WINDOW_RESIZE', 'PAGE_RELOAD',
  'MULTIPLE_DISPLAYS'`;
const NEW_TYPES = `'FACE_TURNED_AWAY', 'FACE_MISMATCH', 'AUDIO_ACTIVITY'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in (${sql.raw(EVENT_TYPES)}, ${sql.raw(NEW_TYPES)}))
  `.execute(db);
  await sql`
    alter table proctoring_events
      add column confidence numeric(4, 3),
      add constraint ck_proctoring_events_confidence
        check (confidence is null or (confidence >= 0 and confidence <= 1))
  `.execute(db);

  await sql`
    alter table proctoring_snapshots
      add column client_snapshot_id varchar(64),
      add column client_captured_at timestamptz,
      add column capture_trigger text not null default 'PERIODIC',
      add column trigger_event varchar(40),
      add column analysis_status text not null default 'RECEIVED',
      add column analysis_provider varchar(50),
      add column face_confidence numeric(4, 3),
      add column face_turned_away boolean,
      add column face_match_score numeric(5, 4),
      add column client_detections jsonb not null default '{}'::jsonb,
      add constraint ck_proctoring_snapshots_trigger
        check (capture_trigger in ('PERIODIC', 'VIOLATION')),
      add constraint ck_proctoring_snapshots_analysis
        check (analysis_status in ('RECEIVED', 'ANALYZED', 'FAILED')),
      add constraint ck_proctoring_snapshots_face_confidence
        check (face_confidence is null or (face_confidence >= 0 and face_confidence <= 1)),
      add constraint ck_proctoring_snapshots_face_match
        check (face_match_score is null or (face_match_score >= 0 and face_match_score <= 1))
  `.execute(db);
  await sql`
    create unique index ux_proctoring_snapshots_client_snapshot
      on proctoring_snapshots (attempt_id, client_snapshot_id)
      where client_snapshot_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index ux_proctoring_snapshots_client_snapshot`.execute(db);
  await sql`
    alter table proctoring_snapshots
      drop constraint ck_proctoring_snapshots_face_match,
      drop constraint ck_proctoring_snapshots_face_confidence,
      drop constraint ck_proctoring_snapshots_analysis,
      drop constraint ck_proctoring_snapshots_trigger,
      drop column client_detections,
      drop column face_match_score,
      drop column face_turned_away,
      drop column face_confidence,
      drop column analysis_provider,
      drop column analysis_status,
      drop column trigger_event,
      drop column capture_trigger,
      drop column client_captured_at,
      drop column client_snapshot_id
  `.execute(db);
  await sql`
    alter table proctoring_events
      drop constraint ck_proctoring_events_confidence,
      drop column confidence
  `.execute(db);
  await sql`delete from proctoring_events where event_type in (${sql.raw(NEW_TYPES)})`.execute(db);
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in (${sql.raw(EVENT_TYPES)}))
  `.execute(db);
}
