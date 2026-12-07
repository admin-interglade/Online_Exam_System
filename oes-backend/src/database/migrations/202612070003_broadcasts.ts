import { type Kysely, sql } from 'kysely';

import { auditColumns, organizationColumn, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Broadcast announcements and automatic exam reminders (docs/broadcasts-api.md).
 *
 * - `broadcasts`: an announcement, who it targets, on which channels, and when. The processing
 *   job claims a due row with `FOR UPDATE SKIP LOCKED` and holds it through `locked_until`.
 *   `client_request_id` makes a repeated submit return the first broadcast.
 * - `broadcast_recipients`: one row per student and channel, written by the job. It links to the
 *   email, SMS or in-app notification that carries the delivery status, or records why nothing
 *   was queued. Unique per broadcast, student and channel, so a resumed job never sends twice.
 * - `exam_reminder_settings`: per organization, the hours before an exam at which registered
 *   students are reminded, and on which channels.
 * - `exam_reminder_dispatches`: one row per exam, start time and interval that was handled, so
 *   a reminder is sent once. A rescheduled exam has a new start time and is reminded again.
 * - In-app notifications get the categories ANNOUNCEMENT and EXAM_REMINDER.
 *
 * Permissions are mirrored in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  [
    'broadcasts:read',
    'View broadcast announcements, their delivery statistics and failed deliveries',
    ['PORTAL_ADMIN'],
  ],
  [
    'broadcasts:manage',
    'Create, schedule, change and cancel broadcast announcements; configure exam reminders',
    ['PORTAL_ADMIN'],
  ],
] as const;

const OLD_CATEGORIES = sql`('PAYMENT', 'EXAM_SCHEDULE', 'RESULT', 'STUDY_MATERIAL', 'REATTEMPT_REMINDER')`;
const NEW_CATEGORIES = sql`('PAYMENT', 'EXAM_SCHEDULE', 'RESULT', 'STUDY_MATERIAL', 'REATTEMPT_REMINDER', 'ANNOUNCEMENT', 'EXAM_REMINDER')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create sequence broadcast_reference_seq start 1001`.execute(db);

  await db.schema
    .createTable('broadcasts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('reference', 'varchar(20)', (col) =>
      col
        .notNull()
        .unique()
        .defaultTo(sql`'BC-' || nextval('broadcast_reference_seq')`),
    )
    .addColumn('title', 'varchar(200)', (col) => col.notNull())
    .addColumn('message', 'text', (col) => col.notNull())
    .addColumn('target_type', 'varchar(20)', (col) => col.notNull())
    .addColumn('school_ids', sql`uuid[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('category_ids', sql`uuid[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('exam_level_ids', sql`uuid[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('channels', sql`text[]`, (col) => col.notNull())
    .addColumn('send_mode', 'varchar(10)', (col) => col.notNull())
    .addColumn('scheduled_at', 'timestamptz')
    .addColumn('status', 'varchar(12)', (col) => col.notNull())
    // Students matched when the broadcast was saved; replaced by the real number when it is sent.
    .addColumn('total_recipients', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('client_request_id', 'uuid')
    .addColumn('locked_until', 'timestamptz')
    .addColumn('started_at', 'timestamptz')
    // Set when every recipient row exists; delivery may still be in progress.
    .addColumn('recipients_resolved_at', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('cancelled_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('failure_reason', 'varchar(300)')
    .$call(auditColumns)
    .addCheckConstraint('ck_broadcasts_title', sql`btrim(title) <> ''`)
    .addCheckConstraint('ck_broadcasts_message', sql`btrim(message) <> ''`)
    .addCheckConstraint(
      'ck_broadcasts_target_type',
      sql`target_type in ('ALL', 'SCHOOL', 'CATEGORY', 'LEVEL', 'COMBINATION')`,
    )
    .addCheckConstraint(
      'ck_broadcasts_channels',
      sql`cardinality(channels) >= 1 and channels <@ array['EMAIL', 'SMS', 'IN_APP']`,
    )
    .addCheckConstraint('ck_broadcasts_send_mode', sql`send_mode in ('IMMEDIATE', 'SCHEDULED')`)
    .addCheckConstraint(
      'ck_broadcasts_schedule',
      sql`send_mode <> 'SCHEDULED' or scheduled_at is not null`,
    )
    .addCheckConstraint(
      'ck_broadcasts_status',
      sql`status in ('SCHEDULED', 'PROCESSING', 'COMPLETED', 'CANCELLED', 'FAILED')`,
    )
    .execute();
  await withUpdatedAtTrigger(db, 'broadcasts');
  await db.schema
    .createIndex('ix_broadcasts_organization_created')
    .on('broadcasts')
    .columns(['organization_id', 'created_at'])
    .execute();
  await sql`
    create unique index uq_broadcasts_client_request
      on broadcasts (organization_id, client_request_id) where client_request_id is not null
  `.execute(db);
  await sql`
    create index ix_broadcasts_due on broadcasts (scheduled_at)
      where status in ('SCHEDULED', 'PROCESSING')
  `.execute(db);

  await db.schema
    .createTable('broadcast_recipients')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('broadcast_id', 'uuid', (col) =>
      col.notNull().references('broadcasts.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('channel', 'varchar(10)', (col) => col.notNull())
    // QUEUED: a notification exists and carries the status. SKIPPED: nothing was queued.
    .addColumn('state', 'varchar(10)', (col) => col.notNull())
    .addColumn('skip_reason', 'varchar(30)')
    .addColumn('email_notification_id', 'uuid', (col) =>
      col.references('email_notifications.id').onDelete('set null'),
    )
    .addColumn('message_notification_id', 'uuid', (col) =>
      col.references('message_notifications.id').onDelete('set null'),
    )
    .addColumn('in_app_notification_id', 'uuid', (col) =>
      col.references('notifications.id').onDelete('set null'),
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_broadcast_recipients', ['broadcast_id', 'user_id', 'channel'])
    .addCheckConstraint(
      'ck_broadcast_recipients_channel',
      sql`channel in ('EMAIL', 'SMS', 'IN_APP')`,
    )
    .addCheckConstraint('ck_broadcast_recipients_state', sql`state in ('QUEUED', 'SKIPPED')`)
    .execute();
  for (const column of ['email_notification_id', 'message_notification_id']) {
    await sql`
      create index ${sql.raw(`ix_broadcast_recipients_${column}`)}
        on broadcast_recipients (${sql.ref(column)}) where ${sql.ref(column)} is not null
    `.execute(db);
  }

  await db.schema
    .createTable('exam_reminder_settings')
    .addColumn('organization_id', 'uuid', (col) =>
      col.primaryKey().references('organizations.id').onDelete('cascade'),
    )
    .addColumn('enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('intervals_hours', sql`integer[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('channels', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .$call(auditColumns)
    .addCheckConstraint(
      'ck_exam_reminder_settings_channels',
      sql`channels <@ array['EMAIL', 'SMS', 'IN_APP']`,
    )
    .execute();
  await withUpdatedAtTrigger(db, 'exam_reminder_settings');

  await db.schema
    .createTable('exam_reminder_dispatches')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('exam_id', 'uuid', (col) => col.notNull().references('exams.id').onDelete('cascade'))
    .addColumn('exam_starts_at', 'timestamptz', (col) => col.notNull())
    .addColumn('interval_hours', 'integer', (col) => col.notNull())
    // SENT: students were reminded. SUPERSEDED: a shorter interval was already due.
    .addColumn('outcome', 'varchar(12)', (col) => col.notNull())
    .addColumn('recipients', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_exam_reminder_dispatches', [
      'exam_id',
      'exam_starts_at',
      'interval_hours',
    ])
    .addCheckConstraint(
      'ck_exam_reminder_dispatches_outcome',
      sql`outcome in ('SENT', 'SUPERSEDED')`,
    )
    .execute();

  await sql`alter table notifications drop constraint ck_notifications_category`.execute(db);
  await sql`
    alter table notifications add constraint ck_notifications_category
      check (category in ${NEW_CATEGORIES})
  `.execute(db);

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
  await sql`delete from notifications where category in ('ANNOUNCEMENT', 'EXAM_REMINDER')`.execute(
    db,
  );
  await sql`alter table notifications drop constraint ck_notifications_category`.execute(db);
  await sql`
    alter table notifications add constraint ck_notifications_category
      check (category in ${OLD_CATEGORIES})
  `.execute(db);
  await db.schema.dropTable('exam_reminder_dispatches').execute();
  await db.schema.dropTable('exam_reminder_settings').execute();
  await db.schema.dropTable('broadcast_recipients').execute();
  await db.schema.dropTable('broadcasts').execute();
  await sql`drop sequence if exists broadcast_reference_seq`.execute(db);
}
