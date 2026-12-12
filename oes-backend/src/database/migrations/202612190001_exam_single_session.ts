import { type Kysely, sql } from 'kysely';

/**
 * One active exam session per student (docs/exam-single-session-api.md).
 *
 * - `exam_attempts`: the concurrent-session policy captured at start and the device fingerprint
 *   (a SHA-256 hex the browser computed) of the device that started the attempt (ip and user
 *   agent already exist).
 * - `exam_attempt_sessions`: the fingerprint and the sign-in (auth session) behind each exam
 *   session, so a second device can be told apart from a second tab.
 * - `auth_sessions`: the fingerprint of the sign-in and the new revoke reason
 *   EXAM_SESSION_REPLACED (the first device was signed out by the second one).
 * - `login_events`: the new failure reason ACTIVE_EXAM_SESSION.
 * - `proctoring_events`: ip, user agent and fingerprint of the event and the two new event types.
 */
const EVENT_TYPES = `'TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY_PASTE',
        'NO_FACE', 'MULTIPLE_FACES', 'CAMERA_DENIED', 'CAMERA_LOST', 'NETWORK_LOST', 'OTHER',
        'NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED', 'EXAM_RESUMED', 'SESSION_STARTED',
        'SESSION_ENDED'`;
const REVOKE_REASONS = `'LOGOUT', 'ROTATED', 'EXPIRED', 'ACCOUNT_INACTIVE', 'ADMIN',
         'PASSWORD_RESET', 'PASSWORD_CHANGED', 'REFRESH_REUSE'`;
const FAILURE_REASONS = `'INVALID_CREDENTIALS', 'ACCOUNT_LOCKED', 'ACCOUNT_DISABLED',
        'VERIFICATION_REQUIRED', 'NO_ROLE'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table exam_attempts
      add column concurrent_session_policy text,
      add column device_fingerprint varchar(64),
      add constraint ck_exam_attempts_concurrent_session_policy
        check (concurrent_session_policy is null
          or concurrent_session_policy in ('BLOCK_NEW', 'TERMINATE_PREVIOUS'))
  `.execute(db);
  await sql`
    alter table exam_attempt_sessions
      add column device_fingerprint varchar(64),
      add column auth_session_id uuid
  `.execute(db);
  await sql`alter table auth_sessions add column device_fingerprint varchar(64)`.execute(db);
  await sql`
    alter table auth_sessions
      drop constraint ck_auth_sessions_revoked_reason,
      add constraint ck_auth_sessions_revoked_reason check (revoked_reason is null
        or revoked_reason in (${sql.raw(REVOKE_REASONS)}, 'EXAM_SESSION_REPLACED'))
  `.execute(db);
  await sql`
    alter table login_events
      drop constraint ck_login_events_failure_reason,
      add constraint ck_login_events_failure_reason check (
        (result = 'SUCCESS' and failure_reason is null) or (result = 'FAILURE' and failure_reason in
        (${sql.raw(FAILURE_REASONS)}, 'ACTIVE_EXAM_SESSION')))
  `.execute(db);
  await sql`
    alter table proctoring_events
      add column ip varchar(64),
      add column user_agent varchar(512),
      add column device_fingerprint varchar(64)
  `.execute(db);
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in (${sql.raw(EVENT_TYPES)}, 'CONCURRENT_SESSION_BLOCKED',
        'CONCURRENT_SESSION_TERMINATED'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from proctoring_events where event_type in ('CONCURRENT_SESSION_BLOCKED',
    'CONCURRENT_SESSION_TERMINATED')`.execute(db);
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in (${sql.raw(EVENT_TYPES)}))
  `.execute(db);
  await sql`
    alter table proctoring_events
      drop column ip, drop column user_agent, drop column device_fingerprint
  `.execute(db);
  await sql`
    update login_events set failure_reason = 'INVALID_CREDENTIALS'
      where failure_reason = 'ACTIVE_EXAM_SESSION'
  `.execute(db);
  await sql`
    alter table login_events
      drop constraint ck_login_events_failure_reason,
      add constraint ck_login_events_failure_reason check (
        (result = 'SUCCESS' and failure_reason is null) or (result = 'FAILURE' and failure_reason in
        (${sql.raw(FAILURE_REASONS)})))
  `.execute(db);
  await sql`
    update auth_sessions set revoked_reason = 'ADMIN' where revoked_reason = 'EXAM_SESSION_REPLACED'
  `.execute(db);
  await sql`
    alter table auth_sessions
      drop constraint ck_auth_sessions_revoked_reason,
      add constraint ck_auth_sessions_revoked_reason check (revoked_reason is null
        or revoked_reason in (${sql.raw(REVOKE_REASONS)}))
  `.execute(db);
  await sql`alter table auth_sessions drop column device_fingerprint`.execute(db);
  await sql`
    alter table exam_attempt_sessions
      drop column device_fingerprint, drop column auth_session_id
  `.execute(db);
  await sql`
    alter table exam_attempts
      drop constraint ck_exam_attempts_concurrent_session_policy,
      drop column concurrent_session_policy, drop column device_fingerprint
  `.execute(db);
}
