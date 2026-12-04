import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * School Results and Reports (ADR 0014): `school_report_exports`, one row per XLSX/PDF export a
 * School Admin requests. A background job (`school-results` module) claims PENDING rows with
 * `FOR UPDATE SKIP LOCKED`, writes the file to private object storage under a generated key and
 * records its size and SHA-256. Files are downloaded only through the API, which re-checks the
 * school and the expiry; expired files are deleted from storage and the row becomes EXPIRED.
 *
 * `filters` holds the validated report filters (never a school id: the school is the row's own
 * `school_id`, taken from the requester's session).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('school_report_exports')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) =>
      col.notNull().references('schools.id').onDelete('restrict'),
    )
    .addColumn('requested_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('report_type', 'varchar(30)', (col) => col.notNull())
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
      'ck_school_report_exports_type',
      sql`report_type in ('RESULTS', 'SECTION_PERFORMANCE', 'QUALIFIED_STUDENTS')`,
    )
    .addCheckConstraint('ck_school_report_exports_format', sql`format in ('XLSX', 'PDF')`)
    .addCheckConstraint(
      'ck_school_report_exports_status',
      sql`status in ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED')`,
    )
    .addCheckConstraint('ck_school_report_exports_attempts', sql`attempts >= 0`)
    .addCheckConstraint(
      'ck_school_report_exports_file',
      sql`status <> 'COMPLETED' or (storage_key is not null and size_bytes > 0
        and sha256 is not null and completed_at is not null and expires_at is not null)`,
    )
    .execute();
  // The job queue: oldest pending first.
  await db.schema
    .createIndex('ix_school_report_exports_status_requested_at')
    .on('school_report_exports')
    .columns(['status', 'requested_at'])
    .execute();
  // A school's recent exports.
  await db.schema
    .createIndex('ix_school_report_exports_organization_school')
    .on('school_report_exports')
    .columns(['organization_id', 'school_id', 'requested_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'school_report_exports');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('school_report_exports').execute();
}
