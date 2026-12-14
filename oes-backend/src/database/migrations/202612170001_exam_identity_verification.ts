import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Pre-exam identity verification (docs/exam-identity-verification-api.md).
 *
 * - `exam_identity_verifications`: the authoritative verification of one student for one exam
 *   sitting. It is created before the attempt exists (the student verifies, then starts) and is
 *   linked to the attempt when `POST /start` creates it (`attempt_id`). At most one row per
 *   student and exam is still unlinked. It keeps the outcome, the face-match score and threshold
 *   used, the provider, and the review state of a reviewable outcome.
 * - `exam_identity_evidence`: each image submitted (SELFIE or ID_CARD). The image lives in private
 *   object storage; the row keeps its key, sniffed type, size and SHA-256. An ID card image is
 *   evidence only: `document_status` stays NOT_VERIFIED until a document check exists.
 *
 * Retention: every row carries `retention_until`; a purge job deletes the stored image and sets
 * `purged_at`. Rows go with their verification (`on delete cascade`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('exam_identity_verifications')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('attempt_id', 'uuid', (col) =>
      col.references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('reason', 'text')
    .addColumn('face_match_score', sql`numeric(5,4)`)
    .addColumn('threshold', sql`numeric(5,4)`)
    .addColumn('provider', 'varchar(50)')
    .addColumn('selfie_submissions', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('id_card_submissions', 'smallint', (col) => col.notNull().defaultTo(0))
    // Set while a selfie is being compared, so a second submission cannot run beside it.
    .addColumn('in_progress_since', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('review_status', 'text', (col) => col.notNull().defaultTo('NOT_REQUIRED'))
    .addColumn('reviewed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('reviewed_at', 'timestamptz')
    .addColumn('review_note', 'varchar(500)')
    .addColumn('retention_until', 'timestamptz', (col) => col.notNull())
    .$call(timestamps)
    .addCheckConstraint(
      'ck_exam_identity_verifications_status',
      sql`status in ('PENDING', 'IN_PROGRESS', 'VERIFIED', 'MISMATCH', 'FAILED', 'MANUAL_REVIEW')`,
    )
    .addCheckConstraint(
      'ck_exam_identity_verifications_reason',
      sql`reason is null or reason in ('BELOW_THRESHOLD', 'NO_FACE_DETECTED',
        'NO_PROFILE_PHOTO', 'SERVICE_UNAVAILABLE')`,
    )
    .addCheckConstraint(
      'ck_exam_identity_verifications_score',
      sql`(face_match_score is null or (face_match_score >= 0 and face_match_score <= 1))
        and (threshold is null or (threshold > 0 and threshold <= 1))`,
    )
    .addCheckConstraint(
      'ck_exam_identity_verifications_review_status',
      sql`review_status in ('NOT_REQUIRED', 'PENDING', 'CLEARED', 'REJECTED')`,
    )
    .addCheckConstraint(
      'ck_exam_identity_verifications_reviewed',
      sql`review_status not in ('CLEARED', 'REJECTED') or reviewed_at is not null`,
    )
    .addCheckConstraint(
      'ck_exam_identity_verifications_submissions',
      sql`selfie_submissions >= 0 and id_card_submissions >= 0`,
    )
    .execute();
  // One open (not yet started) verification per student and exam.
  await sql`
    create unique index uq_exam_identity_verifications_open on exam_identity_verifications
      (student_id, exam_id) where attempt_id is null
  `.execute(db);
  await sql`
    create unique index uq_exam_identity_verifications_attempt on exam_identity_verifications
      (attempt_id) where attempt_id is not null
  `.execute(db);
  await sql`
    create index ix_exam_identity_verifications_review_queue on exam_identity_verifications
      (organization_id, review_status, created_at) where review_status = 'PENDING'
  `.execute(db);
  await db.schema
    .createIndex('ix_exam_identity_verifications_retention')
    .on('exam_identity_verifications')
    .column('retention_until')
    .execute();
  await withUpdatedAtTrigger(db, 'exam_identity_verifications');

  await db.schema
    .createTable('exam_identity_evidence')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('verification_id', 'uuid', (col) =>
      col.notNull().references('exam_identity_verifications.id').onDelete('cascade'),
    )
    .addColumn('evidence_type', 'text', (col) => col.notNull())
    .addColumn('submission_id', 'varchar(64)', (col) => col.notNull())
    .addColumn('storage_key', 'varchar(512)', (col) => col.notNull())
    .addColumn('content_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('size_bytes', 'integer', (col) => col.notNull())
    .addColumn('sha256', 'char(64)', (col) => col.notNull())
    .addColumn('document_status', 'text', (col) => col.notNull().defaultTo('NOT_APPLICABLE'))
    .addColumn('captured_at', 'timestamptz', (col) => col.notNull())
    .addColumn('retention_until', 'timestamptz', (col) => col.notNull())
    .addColumn('purged_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_exam_identity_evidence_submission', [
      'verification_id',
      'evidence_type',
      'submission_id',
    ])
    .addCheckConstraint(
      'ck_exam_identity_evidence_type',
      sql`evidence_type in ('SELFIE', 'ID_CARD')`,
    )
    .addCheckConstraint(
      'ck_exam_identity_evidence_document_status',
      sql`(evidence_type = 'SELFIE' and document_status = 'NOT_APPLICABLE')
        or (evidence_type = 'ID_CARD' and document_status in ('NOT_VERIFIED', 'VERIFIED', 'REJECTED'))`,
    )
    .addCheckConstraint(
      'ck_exam_identity_evidence_content_type',
      sql`content_type in ('image/jpeg', 'image/png', 'image/webp')`,
    )
    .addCheckConstraint('ck_exam_identity_evidence_size', sql`size_bytes > 0`)
    .addCheckConstraint(
      'ck_exam_identity_evidence_submission',
      sql`submission_id ~ '^[A-Za-z0-9_-]{8,64}$'`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_identity_evidence_verification')
    .on('exam_identity_evidence')
    .columns(['verification_id', 'evidence_type', 'captured_at'])
    .execute();
  await sql`
    create index ix_exam_identity_evidence_retention on exam_identity_evidence (retention_until)
    where purged_at is null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('exam_identity_evidence').execute();
  await db.schema.dropTable('exam_identity_verifications').execute();
}
