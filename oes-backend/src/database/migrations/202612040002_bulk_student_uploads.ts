import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Bulk student registration (ADR 0013), owned by the `school-bulk-uploads` module.
 *
 * - `bulk_student_uploads`: one row per uploaded file (a job): school, uploader, original file
 *   reference and checksum, status, row counts, timestamps, and the upload it retries (failed
 *   rows corrected and uploaded again). `reference` is the human job id (BULK-1001).
 * - `bulk_student_upload_rows`: every data row of the file under its original row number, with
 *   the cell values as uploaded, the validation outcome and issues (field, code, message), and
 *   the processing outcome (CREATED / FAILED / SKIPPED) with the student created.
 *
 * Students are created only after the School Admin confirms; a background job processes the
 * PENDING rows, each in its own transaction that also marks the row, so a retry after a crash
 * never creates a student twice (plus a unique index on the registration's upload row).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create sequence bulk_student_upload_reference_seq start with 1001`.execute(db);

  await db.schema
    .createTable('bulk_student_uploads')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('reference', 'varchar(20)', (col) =>
      col
        .notNull()
        .unique()
        .defaultTo(sql`'BULK-' || nextval('bulk_student_upload_reference_seq')`),
    )
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('restrict'),
    )
    .addColumn('school_id', 'uuid', (col) =>
      col.notNull().references('schools.id').onDelete('restrict'),
    )
    .addColumn('uploaded_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('parent_upload_id', 'uuid', (col) =>
      col.references('bulk_student_uploads.id').onDelete('restrict'),
    )
    .addColumn('file_name', 'varchar(200)', (col) => col.notNull())
    .addColumn('file_format', 'varchar(10)', (col) => col.notNull())
    .addColumn('file_size_bytes', 'integer', (col) => col.notNull())
    .addColumn('file_sha256', 'char(64)', (col) => col.notNull())
    // Null once the original file is purged under the retention policy.
    .addColumn('storage_key', 'varchar(512)')
    .addColumn('file_purged_at', 'timestamptz')
    .addColumn('status', 'varchar(30)', (col) => col.notNull())
    .addColumn('ignored_columns', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('total_rows', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('valid_rows', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('invalid_rows', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('duplicate_rows', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('review_rows', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('created_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('failed_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('skipped_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('validated_at', 'timestamptz')
    .addColumn('confirmed_at', 'timestamptz')
    .addColumn('confirmed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('started_at', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('cancelled_at', 'timestamptz')
    // Worker bookkeeping: claimed at, and how many times processing was (re)started.
    .addColumn('locked_at', 'timestamptz')
    .addColumn('attempts', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('error_message', 'varchar(500)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_bulk_student_uploads_format', sql`file_format in ('XLSX', 'CSV')`)
    .addCheckConstraint(
      'ck_bulk_student_uploads_status',
      sql`status in ('READY', 'QUEUED', 'PROCESSING', 'COMPLETED', 'COMPLETED_WITH_ERRORS',
        'FAILED', 'CANCELLED', 'EXPIRED')`,
    )
    .addCheckConstraint(
      'ck_bulk_student_uploads_counts',
      sql`total_rows >= 0 and valid_rows >= 0 and invalid_rows >= 0 and duplicate_rows >= 0
        and review_rows >= 0 and created_count >= 0 and failed_count >= 0 and skipped_count >= 0`,
    )
    .addCheckConstraint(
      'ck_bulk_student_uploads_not_own_parent',
      sql`parent_upload_id is null or parent_upload_id <> id`,
    )
    .execute();
  await db.schema
    .createIndex('ix_bulk_student_uploads_school_created')
    .on('bulk_student_uploads')
    .columns(['organization_id', 'school_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_bulk_student_uploads_queue')
    .on('bulk_student_uploads')
    .columns(['status', 'confirmed_at'])
    .where(sql<boolean>`status in ('QUEUED', 'PROCESSING')`)
    .execute();
  await db.schema
    .createIndex('ix_bulk_student_uploads_parent')
    .on('bulk_student_uploads')
    .column('parent_upload_id')
    .execute();
  await withUpdatedAtTrigger(db, 'bulk_student_uploads');

  await db.schema
    .createTable('bulk_student_upload_rows')
    .addColumn('upload_id', 'uuid', (col) =>
      col.notNull().references('bulk_student_uploads.id').onDelete('cascade'),
    )
    .addColumn('row_number', 'integer', (col) => col.notNull())
    // Cell values as uploaded (text), keyed by template field.
    .addColumn('data', 'jsonb', (col) => col.notNull())
    .addColumn('validation_status', 'varchar(20)', (col) => col.notNull())
    // [{ field, code, message, severity }]
    .addColumn('issues', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('category_name', 'varchar(100)')
    .addColumn('processing_status', 'varchar(20)')
    .addColumn('student_id', 'uuid', (col) =>
      col.references('student_profiles.user_id').onDelete('set null'),
    )
    .addColumn('processed_at', 'timestamptz')
    .addPrimaryKeyConstraint('pk_bulk_student_upload_rows', ['upload_id', 'row_number'])
    .addCheckConstraint('ck_bulk_student_upload_rows_number', sql`row_number >= 2`)
    .addCheckConstraint(
      'ck_bulk_student_upload_rows_validation',
      sql`validation_status in ('VALID', 'INVALID', 'DUPLICATE')`,
    )
    .addCheckConstraint(
      'ck_bulk_student_upload_rows_processing',
      sql`processing_status is null or processing_status in ('PENDING', 'CREATED', 'FAILED', 'SKIPPED')`,
    )
    .addCheckConstraint(
      'ck_bulk_student_upload_rows_created',
      sql`processing_status is distinct from 'CREATED' or processed_at is not null`,
    )
    .execute();
  await db.schema
    .createIndex('ix_bulk_student_upload_rows_processing')
    .on('bulk_student_upload_rows')
    .columns(['upload_id', 'processing_status', 'row_number'])
    .execute();

  // A student created from an upload row is created once, whatever retries happen.
  await sql`
    alter table school_student_registrations
      add constraint fk_school_student_registrations_bulk_upload
        foreign key (bulk_upload_id) references bulk_student_uploads (id) on delete restrict
  `.execute(db);
  await db.schema
    .createIndex('uq_school_student_registrations_bulk_row')
    .on('school_student_registrations')
    .columns(['bulk_upload_id', 'bulk_upload_row'])
    .unique()
    .where(sql.ref('bulk_upload_id'), 'is not', null)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('uq_school_student_registrations_bulk_row').execute();
  await sql`
    alter table school_student_registrations
      drop constraint fk_school_student_registrations_bulk_upload
  `.execute(db);
  await db.schema.dropTable('bulk_student_upload_rows').execute();
  await db.schema.dropTable('bulk_student_uploads').execute();
  await sql`drop sequence bulk_student_upload_reference_seq`.execute(db);
}
