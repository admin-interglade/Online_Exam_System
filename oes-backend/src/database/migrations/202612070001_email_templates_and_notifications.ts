import { type Kysely, sql } from 'kysely';

import {
  auditColumns,
  organizationColumn,
  timestamps,
  withUpdatedAtTrigger,
} from '../migration-helpers.js';

/**
 * Email template management and email notification history (docs/email-notifications-api.md).
 *
 * - `email_templates`: one template per organization, event type and language. The content lives
 *   in its versions.
 * - `email_template_versions`: numbered versions of a template. Only a DRAFT version can be
 *   changed; ACTIVE and INACTIVE versions are immutable, so a queued email can always be rendered
 *   from the version it was created with. At most one version of a template is ACTIVE.
 * - `email_notifications`: one row per email to send. It pins `template_version_id` and keeps the
 *   placeholder values (`payload`), so later template edits never change a queued email. The
 *   delivery job claims QUEUED rows with `FOR UPDATE SKIP LOCKED`. `idempotency_key` makes a
 *   repeated business event queue one email.
 * - `email_delivery_attempts`: one row per attempt to hand the email to the provider.
 * - `email_notification_events`: every status change, in order. `provider_event_id` is unique per
 *   provider, which makes webhook processing idempotent.
 *
 * Permissions are mirrored in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  ['email-templates:read', 'View email templates and their versions', ['PORTAL_ADMIN']],
  [
    'email-templates:manage',
    'Create, change, activate, deactivate and test email templates',
    ['PORTAL_ADMIN'],
  ],
  [
    'email-notifications:read',
    'View email notification history and delivery details',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
  ['email-history:read', 'View own email history', ['STUDENT']],
] as const;

const STATUSES = sql`('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'CANCELLED')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- email_templates ------------------------------------------------------------------------
  await db.schema
    .createTable('email_templates')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('name', 'varchar(150)', (col) => col.notNull())
    .addColumn('event_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('language', 'varchar(10)', (col) => col.notNull())
    .$call(auditColumns)
    .addUniqueConstraint('uq_email_templates_event_language', [
      'organization_id',
      'event_type',
      'language',
    ])
    .addCheckConstraint('ck_email_templates_name_not_blank', sql`btrim(name) <> ''`)
    .execute();
  await withUpdatedAtTrigger(db, 'email_templates');

  // --- email_template_versions ----------------------------------------------------------------
  await db.schema
    .createTable('email_template_versions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('template_id', 'uuid', (col) =>
      col.notNull().references('email_templates.id').onDelete('cascade'),
    )
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('subject', 'varchar(200)', (col) => col.notNull())
    .addColumn('html_body', 'text', (col) => col.notNull())
    .addColumn('text_body', 'text', (col) => col.notNull())
    .addColumn('status', 'varchar(10)', (col) => col.notNull().defaultTo('DRAFT'))
    .addColumn('activated_at', 'timestamptz')
    .addColumn('deactivated_at', 'timestamptz')
    .$call(auditColumns)
    .addUniqueConstraint('uq_email_template_versions_number', ['template_id', 'version'])
    .addCheckConstraint('ck_email_template_versions_version', sql`version >= 1`)
    .addCheckConstraint(
      'ck_email_template_versions_status',
      sql`status in ('DRAFT', 'ACTIVE', 'INACTIVE')`,
    )
    .execute();
  // One ACTIVE version per template: the one new emails are created with.
  await sql`
    create unique index uq_email_template_versions_active
      on email_template_versions (template_id) where status = 'ACTIVE'
  `.execute(db);
  await withUpdatedAtTrigger(db, 'email_template_versions');

  // --- email_notifications --------------------------------------------------------------------
  await sql`create sequence email_notification_reference_seq start with 1001`.execute(db);
  await db.schema
    .createTable('email_notifications')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('reference', 'varchar(20)', (col) =>
      col
        .notNull()
        .unique()
        .defaultTo(sql`'EN-' || nextval('email_notification_reference_seq')`),
    )
    .addColumn('recipient_user_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('recipient_email', 'varchar(254)', (col) => col.notNull())
    .addColumn('recipient_name', 'varchar(200)')
    .addColumn('event_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('language', 'varchar(10)', (col) => col.notNull())
    .addColumn('template_id', 'uuid', (col) =>
      col.notNull().references('email_templates.id').onDelete('restrict'),
    )
    .addColumn('template_version_id', 'uuid', (col) =>
      col.notNull().references('email_template_versions.id').onDelete('restrict'),
    )
    // Snapshots, so the history reads the same after a template is renamed.
    .addColumn('template_name', 'varchar(150)', (col) => col.notNull())
    .addColumn('template_version', 'integer', (col) => col.notNull())
    .addColumn('subject', 'varchar(500)', (col) => col.notNull())
    .addColumn('payload', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('status', 'varchar(12)', (col) => col.notNull().defaultTo('QUEUED'))
    .addColumn('provider', 'varchar(50)')
    .addColumn('provider_message_id', 'varchar(200)')
    .addColumn('reference_module', 'varchar(50)')
    .addColumn('reference_id', 'varchar(100)')
    .addColumn('idempotency_key', 'varchar(200)', (col) => col.notNull())
    .addColumn('attempts', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('retry_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('next_attempt_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('locked_at', 'timestamptz')
    .addColumn('failure_code', 'varchar(50)')
    .addColumn('failure_reason', 'varchar(500)')
    .addColumn('queued_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('sent_at', 'timestamptz')
    .addColumn('delivered_at', 'timestamptz')
    .addColumn('bounced_at', 'timestamptz')
    .addColumn('failed_at', 'timestamptz')
    .addColumn('cancelled_at', 'timestamptz')
    .$call(timestamps)
    .addUniqueConstraint('uq_email_notifications_idempotency', [
      'organization_id',
      'idempotency_key',
    ])
    .addCheckConstraint('ck_email_notifications_status', sql`status in ${STATUSES}`)
    .addCheckConstraint(
      'ck_email_notifications_counts',
      sql`attempts >= 0 and retry_count >= 0 and template_version >= 1`,
    )
    .addCheckConstraint(
      'ck_email_notifications_email',
      sql`recipient_email = lower(recipient_email)`,
    )
    .execute();
  // The delivery queue: due emails, oldest first.
  await sql`
    create index ix_email_notifications_queue
      on email_notifications (next_attempt_at)
      where status in ('QUEUED', 'PROCESSING')
  `.execute(db);
  // Admin history, newest first.
  await db.schema
    .createIndex('ix_email_notifications_organization_created_at')
    .on('email_notifications')
    .columns(['organization_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_email_notifications_organization_status')
    .on('email_notifications')
    .columns(['organization_id', 'status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_email_notifications_organization_recipient')
    .on('email_notifications')
    .columns(['organization_id', 'recipient_email'])
    .execute();
  await db.schema
    .createIndex('ix_email_notifications_reference')
    .on('email_notifications')
    .columns(['organization_id', 'reference_module', 'reference_id'])
    .execute();
  // A student's own history.
  await db.schema
    .createIndex('ix_email_notifications_recipient_user')
    .on('email_notifications')
    .columns(['recipient_user_id', 'created_at'])
    .execute();
  // Webhooks find the email by the provider's message id.
  await sql`
    create index ix_email_notifications_provider_message
      on email_notifications (provider, provider_message_id)
      where provider_message_id is not null
  `.execute(db);
  await db.schema
    .createIndex('ix_email_notifications_template_version')
    .on('email_notifications')
    .column('template_version_id')
    .execute();
  await withUpdatedAtTrigger(db, 'email_notifications');

  // --- email_delivery_attempts ----------------------------------------------------------------
  await db.schema
    .createTable('email_delivery_attempts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('notification_id', 'uuid', (col) =>
      col.notNull().references('email_notifications.id').onDelete('cascade'),
    )
    .addColumn('attempt_number', 'smallint', (col) => col.notNull())
    .addColumn('outcome', 'varchar(10)', (col) => col.notNull())
    .addColumn('provider', 'varchar(50)')
    .addColumn('provider_message_id', 'varchar(200)')
    .addColumn('error_code', 'varchar(50)')
    .addColumn('error_message', 'varchar(500)')
    .addColumn('started_at', 'timestamptz', (col) => col.notNull())
    .addColumn('finished_at', 'timestamptz', (col) => col.notNull())
    .addUniqueConstraint('uq_email_delivery_attempts_number', ['notification_id', 'attempt_number'])
    .addCheckConstraint('ck_email_delivery_attempts_outcome', sql`outcome in ('SENT', 'FAILED')`)
    .execute();

  // --- email_notification_events --------------------------------------------------------------
  await db.schema
    .createTable('email_notification_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('notification_id', 'uuid', (col) =>
      col.notNull().references('email_notifications.id').onDelete('cascade'),
    )
    .addColumn('from_status', 'varchar(12)')
    .addColumn('to_status', 'varchar(12)', (col) => col.notNull())
    .addColumn('source', 'varchar(10)', (col) => col.notNull())
    .addColumn('detail', 'varchar(500)')
    .addColumn('provider', 'varchar(50)')
    .addColumn('provider_event_id', 'varchar(200)')
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_email_notification_events_status', sql`to_status in ${STATUSES}`)
    .addCheckConstraint(
      'ck_email_notification_events_source',
      sql`source in ('SYSTEM', 'PROVIDER', 'ADMIN')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_email_notification_events_notification')
    .on('email_notification_events')
    .columns(['notification_id', 'occurred_at'])
    .execute();
  // A provider event is applied once, however often the provider repeats it.
  await sql`
    create unique index uq_email_notification_events_provider_event
      on email_notification_events (provider, provider_event_id)
      where provider_event_id is not null
  `.execute(db);

  // --- permissions ----------------------------------------------------------------------------
  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // role_permissions rows go with the permissions (on delete cascade).
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await db.schema.dropTable('email_notification_events').execute();
  await db.schema.dropTable('email_delivery_attempts').execute();
  await db.schema.dropTable('email_notifications').execute();
  await sql`drop sequence if exists email_notification_reference_seq`.execute(db);
  await db.schema.dropTable('email_template_versions').execute();
  await db.schema.dropTable('email_templates').execute();
}
