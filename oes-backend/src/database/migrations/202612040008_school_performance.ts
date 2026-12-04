import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * School Performance Comparison (ADR 0019).
 *
 * - `school_performance_exports`: XLSX/CSV exports an Organization Admin requests (ranking,
 *   comparison, section heatmap). A background job claims PENDING rows with `FOR UPDATE SKIP
 *   LOCKED`, writes the file to private object storage and records its size and SHA-256; files
 *   are served only through the API and deleted when they expire. `filters` holds the validated
 *   filters; the organization is the row's own, taken from the requester's session.
 * - `school_performance_shares`: a snapshot (aggregates only, no student data) of one school's
 *   performance report, shared with that school's School Admins. `request_id` makes a repeated
 *   submission return the first share instead of notifying twice.
 * - `school_performance_share_recipients`: who it was shared with and whether the email went out.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('school_performance_exports')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('requested_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('report_type', 'varchar(20)', (col) => col.notNull())
    .addColumn('format', 'varchar(10)', (col) => col.notNull())
    .addColumn('filters', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('status', 'varchar(20)', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('attempts', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('row_count', 'integer')
    .addColumn('file_name', 'varchar(200)')
    .addColumn('storage_key', 'text')
    .addColumn('content_type', 'varchar(100)')
    .addColumn('size_bytes', 'integer')
    .addColumn('sha256', 'char(64)')
    .addColumn('error_code', 'varchar(50)')
    .addColumn('error_message', 'varchar(500)')
    .addColumn('requested_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('started_at', 'timestamptz')
    .addColumn('locked_at', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('expires_at', 'timestamptz')
    .$call(timestamps)
    .addCheckConstraint(
      'ck_school_performance_exports_type',
      sql`report_type in ('RANKING', 'COMPARISON', 'HEATMAP')`,
    )
    .addCheckConstraint('ck_school_performance_exports_format', sql`format in ('XLSX', 'CSV')`)
    .addCheckConstraint(
      'ck_school_performance_exports_status',
      sql`status in ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED')`,
    )
    .addCheckConstraint(
      'ck_school_performance_exports_file',
      sql`status <> 'COMPLETED' or (storage_key is not null and size_bytes > 0
        and sha256 is not null and completed_at is not null and expires_at is not null)`,
    )
    .execute();
  await db.schema
    .createIndex('ix_school_performance_exports_status_requested_at')
    .on('school_performance_exports')
    .columns(['status', 'requested_at'])
    .execute();
  await db.schema
    .createIndex('ix_school_performance_exports_organization')
    .on('school_performance_exports')
    .columns(['organization_id', 'requested_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'school_performance_exports');

  await db.schema
    .createTable('school_performance_shares')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) =>
      col.notNull().references('schools.id').onDelete('restrict'),
    )
    .addColumn('shared_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('request_id', 'uuid', (col) => col.notNull())
    .addColumn('filters', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('snapshot', 'jsonb', (col) => col.notNull())
    .addColumn('message', 'varchar(500)')
    .addColumn('shared_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_school_performance_shares_request', [
      'organization_id',
      'shared_by',
      'request_id',
    ])
    .execute();
  // A School Admin's list of reports shared with their school, newest first.
  await db.schema
    .createIndex('ix_school_performance_shares_school')
    .on('school_performance_shares')
    .columns(['organization_id', 'school_id', 'shared_at'])
    .execute();

  await db.schema
    .createTable('school_performance_share_recipients')
    .addColumn('share_id', 'uuid', (col) =>
      col.notNull().references('school_performance_shares.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('email', 'varchar(254)', (col) => col.notNull())
    .addColumn('delivery_status', 'varchar(10)', (col) => col.notNull())
    .addColumn('delivered_at', 'timestamptz')
    .addColumn('viewed_at', 'timestamptz')
    .addPrimaryKeyConstraint('pk_school_performance_share_recipients', ['share_id', 'user_id'])
    .addCheckConstraint(
      'ck_school_performance_share_recipients_status',
      sql`delivery_status in ('SENT', 'FAILED')`,
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('school_performance_share_recipients').execute();
  await db.schema.dropTable('school_performance_shares').execute();
  await db.schema.dropTable('school_performance_exports').execute();
}
