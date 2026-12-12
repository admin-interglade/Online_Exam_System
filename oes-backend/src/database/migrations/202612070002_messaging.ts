import { type Kysely, sql } from 'kysely';

import {
  auditColumns,
  organizationColumn,
  timestamps,
  withUpdatedAtTrigger,
} from '../migration-helpers.js';

/**
 * SMS and WhatsApp notifications (docs/messaging-api.md).
 *
 * - `sms_templates` / `sms_template_versions`: one template per organization, event type and
 *   language, with numbered versions (same rules as email templates: only a DRAFT is changed, at
 *   most one version is ACTIVE). A version carries its DLT template ID and, optionally, the text
 *   the operator approved, which activation is checked against.
 * - `whatsapp_templates`: a copy of the provider's templates and their approval status, written
 *   only by the sync. `event_type` and `variables` say which event uses a template and which
 *   placeholder fills `{{1}}`, `{{2}}` …; `is_active` is the organization's own switch.
 * - `notification_channel_settings`: per organization, which channels are switched on and the
 *   non-secret SMS settings. Provider credentials are never stored here.
 * - `notification_preferences`: a student's opt-ins per channel. No row = the defaults.
 * - `message_notifications`: one row per SMS or WhatsApp message. `payload` holds the placeholder
 *   values and is emptied as soon as a sensitive message (an OTP) leaves the queue. The delivery
 *   job claims due rows with `FOR UPDATE SKIP LOCKED` and holds them through `locked_until`.
 * - `message_delivery_attempts`, `message_notification_events`: attempts and status changes;
 *   `provider_event_id` is unique per provider, which makes callbacks idempotent.
 *
 * Permissions are mirrored in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  ['message-templates:read', 'View SMS and WhatsApp templates', ['PORTAL_ADMIN']],
  [
    'message-templates:manage',
    'Create, change, activate and deactivate SMS templates; map WhatsApp templates',
    ['PORTAL_ADMIN'],
  ],
  [
    'message-notifications:read',
    'View SMS and WhatsApp notification metrics, history and delivery details',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
  [
    'message-notifications:retry',
    'Re-queue a failed SMS or WhatsApp notification',
    ['PORTAL_ADMIN'],
  ],
  [
    'notification-channels:read',
    'View notification channel configuration and health',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
  ['notification-channels:manage', 'Change notification channel configuration', ['PORTAL_ADMIN']],
  ['notification-preferences:manage', 'View and change own notification preferences', ['STUDENT']],
  ['notification-history:read', 'View own SMS and WhatsApp notification history', ['STUDENT']],
] as const;

const STATUSES = sql`('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'EXPIRED', 'REJECTED')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- sms_templates --------------------------------------------------------------------------
  await db.schema
    .createTable('sms_templates')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('name', 'varchar(150)', (col) => col.notNull())
    .addColumn('event_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('language', 'varchar(10)', (col) => col.notNull())
    .$call(auditColumns)
    .addUniqueConstraint('uq_sms_templates_event_language', [
      'organization_id',
      'event_type',
      'language',
    ])
    .addCheckConstraint('ck_sms_templates_name_not_blank', sql`btrim(name) <> ''`)
    .execute();
  await withUpdatedAtTrigger(db, 'sms_templates');

  await db.schema
    .createTable('sms_template_versions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('template_id', 'uuid', (col) =>
      col.notNull().references('sms_templates.id').onDelete('cascade'),
    )
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('dlt_template_id', 'varchar(30)')
    // The text the operator approved, with {#var#} where variables go. Optional.
    .addColumn('dlt_approved_text', 'text')
    .addColumn('status', 'varchar(10)', (col) => col.notNull().defaultTo('DRAFT'))
    .addColumn('activated_at', 'timestamptz')
    .addColumn('deactivated_at', 'timestamptz')
    .$call(auditColumns)
    .addUniqueConstraint('uq_sms_template_versions_number', ['template_id', 'version'])
    .addCheckConstraint('ck_sms_template_versions_version', sql`version >= 1`)
    .addCheckConstraint(
      'ck_sms_template_versions_status',
      sql`status in ('DRAFT', 'ACTIVE', 'INACTIVE')`,
    )
    .execute();
  await sql`
    create unique index uq_sms_template_versions_active
      on sms_template_versions (template_id) where status = 'ACTIVE'
  `.execute(db);
  await withUpdatedAtTrigger(db, 'sms_template_versions');

  // --- whatsapp_templates ---------------------------------------------------------------------
  await db.schema
    .createTable('whatsapp_templates')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('provider', 'varchar(50)', (col) => col.notNull())
    .addColumn('provider_template_name', 'varchar(200)', (col) => col.notNull())
    .addColumn('language', 'varchar(10)', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('variable_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('approval_status', 'varchar(10)', (col) => col.notNull())
    // False once the provider no longer lists the template.
    .addColumn('listed_by_provider', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('event_type', 'varchar(50)')
    .addColumn('variables', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('synced_at', 'timestamptz', (col) => col.notNull())
    .$call(auditColumns)
    .addUniqueConstraint('uq_whatsapp_templates_provider_name', [
      'organization_id',
      'provider',
      'provider_template_name',
      'language',
    ])
    .addCheckConstraint(
      'ck_whatsapp_templates_approval',
      sql`approval_status in ('APPROVED', 'PENDING', 'REJECTED', 'PAUSED')`,
    )
    .addCheckConstraint(
      'ck_whatsapp_templates_active_mapped',
      sql`not is_active or event_type is not null`,
    )
    .execute();
  // One active WhatsApp template per event and language: the one a new message uses.
  await sql`
    create unique index uq_whatsapp_templates_active_event
      on whatsapp_templates (organization_id, event_type, language) where is_active
  `.execute(db);
  await withUpdatedAtTrigger(db, 'whatsapp_templates');

  // --- notification_channel_settings ----------------------------------------------------------
  await db.schema
    .createTable('notification_channel_settings')
    .addColumn('organization_id', 'uuid', (col) => col.primaryKey())
    .addColumn('sms_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('sms_sender_id', 'varchar(11)')
    .addColumn('dlt_entity_id', 'varchar(30)')
    .addColumn('whatsapp_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('last_webhook_at', 'timestamptz')
    .addColumn('last_webhook_provider', 'varchar(50)')
    .$call(auditColumns)
    .execute();
  await withUpdatedAtTrigger(db, 'notification_channel_settings');

  // --- notification_preferences ---------------------------------------------------------------
  await db.schema
    .createTable('notification_preferences')
    .addColumn('user_id', 'uuid', (col) =>
      col.primaryKey().references('users.id').onDelete('cascade'),
    )
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('sms', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('whatsapp', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('email', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('promotional', 'boolean', (col) => col.notNull().defaultTo(false))
    .$call(timestamps)
    .execute();
  await withUpdatedAtTrigger(db, 'notification_preferences');

  // --- message_notifications ------------------------------------------------------------------
  await sql`create sequence message_notification_reference_seq start with 1001`.execute(db);
  await db.schema
    .createTable('message_notifications')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('reference', 'varchar(20)', (col) =>
      col
        .notNull()
        .unique()
        .defaultTo(sql`'MN-' || nextval('message_notification_reference_seq')`),
    )
    .addColumn('channel', 'varchar(10)', (col) => col.notNull())
    .addColumn('recipient_user_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('recipient_phone', 'varchar(16)', (col) => col.notNull())
    .addColumn('recipient_name', 'varchar(200)')
    .addColumn('event_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('language', 'varchar(10)', (col) => col.notNull())
    .addColumn('sms_template_version_id', 'uuid', (col) =>
      col.references('sms_template_versions.id').onDelete('restrict'),
    )
    .addColumn('whatsapp_template_id', 'uuid', (col) =>
      col.references('whatsapp_templates.id').onDelete('restrict'),
    )
    .addColumn('template_name', 'varchar(200)', (col) => col.notNull())
    .addColumn('template_version', 'integer')
    // What the message is about, safe to show to its recipient. Never the message text.
    .addColumn('description', 'varchar(300)', (col) => col.notNull())
    .addColumn('payload', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('status', 'varchar(10)', (col) => col.notNull().defaultTo('QUEUED'))
    .addColumn('provider', 'varchar(50)')
    .addColumn('provider_message_id', 'varchar(200)')
    .addColumn('reference_module', 'varchar(50)')
    .addColumn('reference_id', 'varchar(100)')
    .addColumn('idempotency_key', 'varchar(200)', (col) => col.notNull())
    .addColumn('attempts', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('retry_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('manual_retries', 'smallint', (col) => col.notNull().defaultTo(0))
    // Attempts allowed in total; a manual retry raises it by one.
    .addColumn('max_attempts', 'smallint', (col) => col.notNull())
    .addColumn('next_attempt_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('locked_until', 'timestamptz')
    // A message that is useless after this moment (an OTP) is EXPIRED instead of sent late.
    .addColumn('expires_at', 'timestamptz')
    .addColumn('failure_code', 'varchar(50)')
    .addColumn('failure_reason', 'varchar(500)')
    .addColumn('queued_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('sent_at', 'timestamptz')
    .addColumn('delivered_at', 'timestamptz')
    .addColumn('read_at', 'timestamptz')
    .addColumn('failed_at', 'timestamptz')
    // Email fallback: NOT_REQUIRED, or what became of the request for one.
    .addColumn('fallback_state', 'varchar(15)', (col) => col.notNull().defaultTo('NOT_REQUIRED'))
    .addColumn('fallback_email_notification_id', 'uuid', (col) =>
      col.references('email_notifications.id').onDelete('set null'),
    )
    .addColumn('fallback_detail', 'varchar(300)')
    .$call(timestamps)
    .addUniqueConstraint('uq_message_notifications_idempotency', [
      'organization_id',
      'idempotency_key',
    ])
    .addCheckConstraint('ck_message_notifications_channel', sql`channel in ('SMS', 'WHATSAPP')`)
    .addCheckConstraint('ck_message_notifications_status', sql`status in ${STATUSES}`)
    .addCheckConstraint(
      'ck_message_notifications_counts',
      sql`attempts >= 0 and retry_count >= 0 and manual_retries >= 0 and max_attempts >= 1`,
    )
    .addCheckConstraint(
      'ck_message_notifications_template',
      sql`(channel = 'SMS' and sms_template_version_id is not null and whatsapp_template_id is null)
        or (channel = 'WHATSAPP' and whatsapp_template_id is not null
            and sms_template_version_id is null)`,
    )
    .addCheckConstraint(
      'ck_message_notifications_fallback',
      sql`fallback_state in ('NOT_REQUIRED', 'REQUESTED', 'UNAVAILABLE')`,
    )
    .execute();
  await sql`
    create index ix_message_notifications_queue
      on message_notifications (next_attempt_at) where status = 'QUEUED'
  `.execute(db);
  await db.schema
    .createIndex('ix_message_notifications_organization_created_at')
    .on('message_notifications')
    .columns(['organization_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_message_notifications_organization_status')
    .on('message_notifications')
    .columns(['organization_id', 'status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_message_notifications_organization_channel')
    .on('message_notifications')
    .columns(['organization_id', 'channel', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_message_notifications_reference')
    .on('message_notifications')
    .columns(['organization_id', 'reference_module', 'reference_id'])
    .execute();
  await db.schema
    .createIndex('ix_message_notifications_recipient_user')
    .on('message_notifications')
    .columns(['recipient_user_id', 'created_at'])
    .execute();
  await sql`
    create index ix_message_notifications_provider_message
      on message_notifications (provider, provider_message_id)
      where provider_message_id is not null
  `.execute(db);
  await db.schema
    .createIndex('ix_message_notifications_sms_version')
    .on('message_notifications')
    .column('sms_template_version_id')
    .execute();
  await db.schema
    .createIndex('ix_message_notifications_whatsapp_template')
    .on('message_notifications')
    .column('whatsapp_template_id')
    .execute();
  await db.schema
    .createIndex('ix_message_notifications_fallback_email')
    .on('message_notifications')
    .column('fallback_email_notification_id')
    .execute();
  await withUpdatedAtTrigger(db, 'message_notifications');

  await db.schema
    .createTable('message_delivery_attempts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('notification_id', 'uuid', (col) =>
      col.notNull().references('message_notifications.id').onDelete('cascade'),
    )
    .addColumn('attempt_number', 'smallint', (col) => col.notNull())
    .addColumn('outcome', 'varchar(10)', (col) => col.notNull())
    .addColumn('provider', 'varchar(50)')
    .addColumn('provider_message_id', 'varchar(200)')
    .addColumn('error_code', 'varchar(50)')
    .addColumn('error_message', 'varchar(500)')
    .addColumn('started_at', 'timestamptz', (col) => col.notNull())
    .addColumn('finished_at', 'timestamptz', (col) => col.notNull())
    .addUniqueConstraint('uq_message_delivery_attempts_number', [
      'notification_id',
      'attempt_number',
    ])
    .addCheckConstraint('ck_message_delivery_attempts_outcome', sql`outcome in ('SENT', 'FAILED')`)
    .execute();

  await db.schema
    .createTable('message_notification_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('notification_id', 'uuid', (col) =>
      col.notNull().references('message_notifications.id').onDelete('cascade'),
    )
    .addColumn('from_status', 'varchar(10)')
    .addColumn('to_status', 'varchar(10)', (col) => col.notNull())
    .addColumn('source', 'varchar(10)', (col) => col.notNull())
    .addColumn('detail', 'varchar(500)')
    .addColumn('provider', 'varchar(50)')
    .addColumn('provider_event_id', 'varchar(200)')
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_message_notification_events_status', sql`to_status in ${STATUSES}`)
    .addCheckConstraint(
      'ck_message_notification_events_source',
      sql`source in ('SYSTEM', 'PROVIDER', 'ADMIN')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_message_notification_events_notification')
    .on('message_notification_events')
    .columns(['notification_id', 'occurred_at'])
    .execute();
  await sql`
    create unique index uq_message_notification_events_provider_event
      on message_notification_events (provider, provider_event_id)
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
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await db.schema.dropTable('message_notification_events').execute();
  await db.schema.dropTable('message_delivery_attempts').execute();
  await db.schema.dropTable('message_notifications').execute();
  await sql`drop sequence if exists message_notification_reference_seq`.execute(db);
  await db.schema.dropTable('notification_preferences').execute();
  await db.schema.dropTable('notification_channel_settings').execute();
  await db.schema.dropTable('whatsapp_templates').execute();
  await db.schema.dropTable('sms_template_versions').execute();
  await db.schema.dropTable('sms_templates').execute();
}
