import { type Kysely, sql } from 'kysely';

import {
  auditColumns,
  organizationColumn,
  timestamps,
  withUpdatedAtTrigger,
} from '../migration-helpers.js';

/**
 * Study materials and proctoring (data model epic).
 *
 * - `study_materials`: files (object storage key) or links, targeted at the whole organization
 *   or narrowed by school, category, level or exam (null = no restriction on that dimension).
 * - `proctoring_snapshots`: webcam images taken during an attempt. The image lives in object
 *   storage; the row keeps its key, hash, analysis flags and review state.
 * - `proctoring_events`: browser and analysis events during an attempt (tab switch, no face...).
 *
 * Retention: every proctoring row carries `retention_until` (set from the `proctoring.retention`
 * system setting when it is written). A purge job deletes the stored image, sets `purged_at`,
 * and later deletes rows past retention. Rows go with their attempt (`on delete cascade`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- study_materials ------------------------------------------------------------------------
  await db.schema
    .createTable('study_materials')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('cascade'))
    .addColumn('category_id', 'uuid', (col) =>
      col.references('student_categories.id').onDelete('restrict'),
    )
    .addColumn('exam_level_id', 'uuid', (col) =>
      col.references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('exam_id', 'uuid', (col) => col.references('exams.id').onDelete('cascade'))
    .addColumn('title', 'varchar(200)', (col) => col.notNull())
    .addColumn('description', 'text')
    .addColumn('material_type', 'text', (col) => col.notNull())
    .addColumn('storage_key', 'varchar(512)')
    .addColumn('external_url', 'varchar(2048)')
    .addColumn('content_type', 'varchar(100)')
    .addColumn('size_bytes', 'bigint')
    .addColumn('is_published', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('published_at', 'timestamptz')
    .$call(auditColumns)
    .addCheckConstraint(
      'ck_study_materials_type',
      sql`material_type in ('PDF', 'DOCUMENT', 'VIDEO', 'IMAGE', 'LINK')`,
    )
    .addCheckConstraint(
      'ck_study_materials_source',
      sql`(material_type = 'LINK' and external_url is not null and storage_key is null)
        or (material_type <> 'LINK' and storage_key is not null and external_url is null)`,
    )
    .addCheckConstraint(
      'ck_study_materials_url',
      sql`external_url is null or external_url ~ '^https://'`,
    )
    .addCheckConstraint('ck_study_materials_size', sql`size_bytes is null or size_bytes >= 0`)
    .addCheckConstraint(
      'ck_study_materials_published',
      sql`not is_published or published_at is not null`,
    )
    .execute();
  await db.schema
    .createIndex('ix_study_materials_organization_published')
    .on('study_materials')
    .columns(['organization_id', 'is_published', 'category_id', 'exam_level_id'])
    .execute();
  await db.schema
    .createIndex('ix_study_materials_school_id')
    .on('study_materials')
    .column('school_id')
    .execute();
  await db.schema
    .createIndex('ix_study_materials_exam_id')
    .on('study_materials')
    .column('exam_id')
    .execute();
  await withUpdatedAtTrigger(db, 'study_materials');

  // --- proctoring_snapshots ---------------------------------------------------------------------
  await db.schema
    .createTable('proctoring_snapshots')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('captured_at', 'timestamptz', (col) => col.notNull())
    .addColumn('storage_key', 'varchar(512)', (col) => col.notNull())
    .addColumn('content_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('size_bytes', 'integer', (col) => col.notNull())
    .addColumn('sha256', 'char(64)', (col) => col.notNull())
    // Analysis output (filled asynchronously).
    .addColumn('face_count', 'smallint')
    .addColumn('flags', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn('review_status', 'text', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('reviewed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('reviewed_at', 'timestamptz')
    .addColumn('review_note', 'varchar(500)')
    .addColumn('retention_until', 'timestamptz', (col) => col.notNull())
    // Set when the stored image has been deleted by the retention job.
    .addColumn('purged_at', 'timestamptz')
    .$call(timestamps)
    .addCheckConstraint(
      'ck_proctoring_snapshots_review_status',
      sql`review_status in ('PENDING', 'CLEARED', 'FLAGGED')`,
    )
    .addCheckConstraint(
      'ck_proctoring_snapshots_reviewed',
      sql`review_status = 'PENDING' or (reviewed_at is not null)`,
    )
    .addCheckConstraint(
      'ck_proctoring_snapshots_content_type',
      sql`content_type in ('image/jpeg', 'image/png', 'image/webp')`,
    )
    .addCheckConstraint('ck_proctoring_snapshots_size', sql`size_bytes > 0`)
    .execute();
  await db.schema
    .createIndex('ix_proctoring_snapshots_attempt_captured_at')
    .on('proctoring_snapshots')
    .columns(['attempt_id', 'captured_at'])
    .execute();
  await sql`
    create index ix_proctoring_snapshots_review_queue on proctoring_snapshots
      (organization_id, review_status, captured_at) where review_status <> 'CLEARED'
  `.execute(db);
  await sql`
    create index ix_proctoring_snapshots_retention on proctoring_snapshots (retention_until)
    where purged_at is null
  `.execute(db);
  await withUpdatedAtTrigger(db, 'proctoring_snapshots');

  // --- proctoring_events ------------------------------------------------------------------------
  await db.schema
    .createTable('proctoring_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('snapshot_id', 'uuid', (col) =>
      col.references('proctoring_snapshots.id').onDelete('set null'),
    )
    .addColumn('event_type', 'text', (col) => col.notNull())
    .addColumn('severity', 'text', (col) => col.notNull().defaultTo('INFO'))
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull())
    .addColumn('details', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('retention_until', 'timestamptz', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_proctoring_events_type',
      sql`event_type in ('TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY_PASTE',
        'NO_FACE', 'MULTIPLE_FACES', 'CAMERA_DENIED', 'CAMERA_LOST', 'NETWORK_LOST', 'OTHER')`,
    )
    .addCheckConstraint(
      'ck_proctoring_events_severity',
      sql`severity in ('INFO', 'WARNING', 'CRITICAL')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_proctoring_events_attempt_occurred_at')
    .on('proctoring_events')
    .columns(['attempt_id', 'occurred_at'])
    .execute();
  await db.schema
    .createIndex('ix_proctoring_events_retention')
    .on('proctoring_events')
    .column('retention_until')
    .execute();
  await sql`
    create index ix_proctoring_events_snapshot_id on proctoring_events (snapshot_id)
    where snapshot_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('proctoring_events').execute();
  await db.schema.dropTable('proctoring_snapshots').execute();
  await db.schema.dropTable('study_materials').execute();
}
