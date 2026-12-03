import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Public website backend (OES-31, OES-32).
 *
 * - `student_categories.priority`: when several active categories match an age and grade, the
 *   lowest priority wins; a tie at the lowest priority stays ambiguous (never guessed). Every
 *   existing row gets the same default, so current behaviour is unchanged until an admin sets
 *   priorities.
 * - `contact_requests`: enquiries from the public contact form, with follow-up status.
 * - `reference_counters`: gap-tolerant daily counters for human-readable references
 *   (`ENQ-20261029-0001`), incremented atomically inside the inserting transaction.
 * - Permissions to view and handle enquiries (Portal Admin and Organization Admin).
 */
const PERMISSIONS = [
  ['contact-requests:read', 'View contact and enquiry requests'],
  ['contact-requests:manage', 'Change the follow-up status of enquiries'],
] as const;

const GRANTS = [
  ['ORGANIZATION_ADMIN', 'contact-requests:read'],
  ['ORGANIZATION_ADMIN', 'contact-requests:manage'],
  ['PORTAL_ADMIN', 'contact-requests:read'],
  ['PORTAL_ADMIN', 'contact-requests:manage'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('student_categories')
    .addColumn('priority', 'smallint', (col) => col.notNull().defaultTo(100))
    .execute();
  await sql`
    alter table student_categories
      add constraint ck_student_categories_priority check (priority between 1 and 1000)
  `.execute(db);

  await db.schema
    .createTable('reference_counters')
    .addColumn('name', 'varchar(50)', (col) => col.notNull())
    .addColumn('period', 'date', (col) => col.notNull())
    .addColumn('last_value', 'integer', (col) => col.notNull())
    .addPrimaryKeyConstraint('pk_reference_counters', ['name', 'period'])
    .addCheckConstraint('ck_reference_counters_value', sql`last_value >= 1`)
    .execute();

  await db.schema
    .createTable('contact_requests')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('reference_no', 'varchar(30)', (col) => col.notNull())
    // Set when a signed-in user submits; public enquiries have none.
    .addColumn('user_id', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('channel', 'text', (col) => col.notNull().defaultTo('WEB_FORM'))
    .addColumn('topic', 'text', (col) => col.notNull())
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .addColumn('email', 'varchar(254)', (col) => col.notNull())
    .addColumn('phone', 'varchar(16)', (col) => col.notNull())
    .addColumn('school_name', 'varchar(200)')
    .addColumn('message', 'varchar(2000)', (col) => col.notNull())
    .addColumn('preferred_time', 'varchar(100)')
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('NEW'))
    .addColumn('handled_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('handled_at', 'timestamptz')
    // For abuse investigation only; never shown in admin lists.
    .addColumn('submitter_ip', 'varchar(64)')
    .$call(timestamps)
    .addUniqueConstraint('uq_contact_requests_reference_no', ['reference_no'])
    .addCheckConstraint(
      'ck_contact_requests_channel',
      sql`channel in ('WEB_FORM', 'EMAIL', 'PHONE', 'WALK_IN')`,
    )
    .addCheckConstraint('ck_contact_requests_topic', sql`topic in ('STUDENT', 'SCHOOL')`)
    .addCheckConstraint(
      'ck_contact_requests_status',
      sql`status in ('NEW', 'IN_PROGRESS', 'CLOSED')`,
    )
    .addCheckConstraint(
      'ck_contact_requests_text',
      sql`btrim(name) <> '' and btrim(message) <> '' and email = lower(email)`,
    )
    .execute();
  await db.schema
    .createIndex('ix_contact_requests_organization_status_created_at')
    .on('contact_requests')
    .columns(['organization_id', 'status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_contact_requests_organization_topic_created_at')
    .on('contact_requests')
    .columns(['organization_id', 'topic', 'created_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'contact_requests');

  const rows = (pairs: readonly (readonly [string, string])[]) =>
    sql.join(pairs.map(([first, second]) => sql`(${first}, ${second})`));
  await sql`insert into permissions (code, description) values ${rows(PERMISSIONS)}`.execute(db);
  await sql`insert into role_permissions (role_code, permission_code) values ${rows(GRANTS)}`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await db.schema.dropTable('contact_requests').execute();
  await db.schema.dropTable('reference_counters').execute();
  await sql`alter table student_categories drop constraint ck_student_categories_priority`.execute(
    db,
  );
  await db.schema.alterTable('student_categories').dropColumn('priority').execute();
}
