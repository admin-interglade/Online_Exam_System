import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Financial report exports (ADR 0018): one row per XLSX/CSV/PDF export an Organization Admin
 * requests. A background job (`financial-reports` module) claims QUEUED rows with
 * `FOR UPDATE SKIP LOCKED`, writes the file to private object storage under a generated key and
 * records its size and SHA-256. Files are served only through the authenticated download
 * endpoint, which re-checks the organization and the expiry; after the retention period the file
 * is deleted and the row becomes EXPIRED (the row itself stays as history).
 *
 * `filters` holds the resolved filters (explicit period and currency), never an organization id:
 * the organization is the row's own `organization_id`, taken from the requester's session.
 * `request_id` makes a repeated submission (double click, retry after a timeout) return the same
 * job.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create sequence financial_report_export_reference_seq start with 1001`.execute(db);
  await db.schema
    .createTable('financial_report_exports')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('reference', 'varchar(20)', (col) =>
      col
        .notNull()
        .unique()
        .defaultTo(sql`'FR-' || nextval('financial_report_export_reference_seq')`),
    )
    .addColumn('requested_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('request_id', 'uuid')
    .addColumn('report_type', 'varchar(30)', (col) => col.notNull())
    .addColumn('format', 'varchar(10)', (col) => col.notNull())
    .addColumn('filters', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('status', 'varchar(20)', (col) => col.notNull().defaultTo('QUEUED'))
    .addColumn('progress', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('attempts', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('retry_count', 'smallint', (col) => col.notNull().defaultTo(0))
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
    .addColumn('file_purged_at', 'timestamptz')
    .$call(timestamps)
    .addCheckConstraint(
      'ck_financial_report_exports_type',
      sql`report_type in ('TRANSACTIONS', 'SCHOOL_PAYMENT_SUMMARY')`,
    )
    .addCheckConstraint('ck_financial_report_exports_format', sql`format in ('XLSX', 'CSV', 'PDF')`)
    .addCheckConstraint(
      'ck_financial_report_exports_status',
      sql`status in ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED')`,
    )
    .addCheckConstraint(
      'ck_financial_report_exports_progress',
      sql`progress between 0 and 100 and attempts >= 0 and retry_count >= 0`,
    )
    .addCheckConstraint(
      'ck_financial_report_exports_file',
      sql`status <> 'COMPLETED' or (storage_key is not null and size_bytes > 0
        and sha256 is not null and completed_at is not null and expires_at is not null)`,
    )
    .execute();
  // A repeated submission returns the first job.
  await sql`
    create unique index uq_financial_report_exports_request
      on financial_report_exports (organization_id, requested_by, request_id)
      where request_id is not null
  `.execute(db);
  // The job queue: oldest waiting first.
  await sql`
    create index ix_financial_report_exports_queue
      on financial_report_exports (requested_at)
      where status in ('QUEUED', 'PROCESSING')
  `.execute(db);
  // The organization's export history, newest first.
  await db.schema
    .createIndex('ix_financial_report_exports_organization_requested_at')
    .on('financial_report_exports')
    .columns(['organization_id', 'requested_at'])
    .execute();
  // Files to delete after the retention period.
  await sql`
    create index ix_financial_report_exports_expiry
      on financial_report_exports (expires_at)
      where status = 'COMPLETED'
  `.execute(db);
  await withUpdatedAtTrigger(db, 'financial_report_exports');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('financial_report_exports').execute();
  await sql`drop sequence if exists financial_report_export_reference_seq`.execute(db);
}
