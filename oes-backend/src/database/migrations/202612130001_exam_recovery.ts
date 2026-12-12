import { type Kysely, sql } from 'kysely';

/**
 * Exam answer recovery (docs/exam-recovery-api.md): answer versions, resume policy and count,
 * exam sessions and the network/session proctor events.
 *
 * - `attempt_answers`: `answer_version` (server, +1 per accepted change) and `client_version`
 *   (highest version the browser sent), so a stale queued answer can never overwrite a newer one.
 * - `exam_attempts`: the resume policy captured at start, the resume count and the active session.
 * - `exam_attempt_sessions`: one row per browser tab/profile that opened the attempt.
 * - `proctoring_events`: the new event types and the session they belong to.
 * - `exam_template_versions.resume_policy`: the per-template policy (null = organization/default).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table attempt_answers
      add column answer_version integer not null default 0,
      add column client_version integer,
      add constraint ck_attempt_answers_versions
        check (answer_version >= 0 and (client_version is null or client_version >= 0))
  `.execute(db);

  await sql`
    alter table exam_attempts
      add column resume_count smallint not null default 0,
      add column max_resumes smallint,
      add column resume_policy jsonb,
      add column last_resumed_at timestamptz,
      add column active_session_id varchar(64),
      add constraint ck_exam_attempts_resume_count
        check (resume_count >= 0 and (max_resumes is null or max_resumes >= 0))
  `.execute(db);

  await sql`
    alter table exam_template_versions add column resume_policy jsonb
  `.execute(db);

  await db.schema
    .createTable('exam_attempt_sessions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('session_id', 'varchar(64)', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('ACTIVE'))
    .addColumn('started_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('last_heartbeat_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('ended_at', 'timestamptz')
    .addColumn('ip', 'varchar(64)')
    .addColumn('user_agent', 'varchar(512)')
    .addUniqueConstraint('uq_exam_attempt_sessions_attempt_session', ['attempt_id', 'session_id'])
    .addCheckConstraint(
      'ck_exam_attempt_sessions_status',
      sql`status in ('ACTIVE', 'ENDED', 'REPLACED')`,
    )
    .execute();
  // At most one running session per attempt.
  await sql`
    create unique index uq_exam_attempt_sessions_one_active
      on exam_attempt_sessions (attempt_id) where status = 'ACTIVE'
  `.execute(db);

  await sql`alter table proctoring_events add column session_id varchar(64)`.execute(db);
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in ('TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY_PASTE',
        'NO_FACE', 'MULTIPLE_FACES', 'CAMERA_DENIED', 'CAMERA_LOST', 'NETWORK_LOST', 'OTHER',
        'NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED', 'EXAM_RESUMED', 'SESSION_STARTED',
        'SESSION_ENDED'))
  `.execute(db);
  // The dedup of an outage reads the latest network event of an attempt.
  await sql`
    create index ix_proctoring_events_network on proctoring_events (attempt_id, created_at desc)
      where event_type in ('NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index ix_proctoring_events_network`.execute(db);
  await sql`delete from proctoring_events where event_type in ('NETWORK_DISCONNECTED',
    'NETWORK_RECONNECTED', 'EXAM_RESUMED', 'SESSION_STARTED', 'SESSION_ENDED')`.execute(db);
  await sql`alter table proctoring_events drop constraint ck_proctoring_events_type`.execute(db);
  await sql`
    alter table proctoring_events add constraint ck_proctoring_events_type
      check (event_type in ('TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY_PASTE',
        'NO_FACE', 'MULTIPLE_FACES', 'CAMERA_DENIED', 'CAMERA_LOST', 'NETWORK_LOST', 'OTHER'))
  `.execute(db);
  await sql`alter table proctoring_events drop column session_id`.execute(db);
  await db.schema.dropTable('exam_attempt_sessions').execute();
  await sql`alter table exam_template_versions drop column resume_policy`.execute(db);
  await sql`
    alter table exam_attempts
      drop constraint ck_exam_attempts_resume_count,
      drop column active_session_id,
      drop column last_resumed_at,
      drop column resume_policy,
      drop column max_resumes,
      drop column resume_count
  `.execute(db);
  await sql`
    alter table attempt_answers
      drop constraint ck_attempt_answers_versions,
      drop column client_version,
      drop column answer_version
  `.execute(db);
}
