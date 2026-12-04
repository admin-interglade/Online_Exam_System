import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Students registered by their school (ADR 0013), owned by the `school-students` module.
 *
 * - `school_student_registrations`: one row per student a School Admin registered (one at a time
 *   or from a bulk upload): who registered them, the optional client request id that makes a
 *   retried submission return the same student, and the delivery state of the activation
 *   message per channel (tracked apart from the account itself).
 * - `guardian_consents`: the guardian-consent state of a student registered by a school, with
 *   the guardian's contact details captured at registration. Only the student's own session can
 *   record consent (at first sign-in); nothing lets an administrator mark it given.
 *
 * The activation link itself is an `account_invitations` row (ADR 0008): only a hash of the
 * token is stored, it works once and it expires.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('school_student_registrations')
    .addColumn('student_id', 'uuid', (col) =>
      col.primaryKey().references('student_profiles.user_id').onDelete('cascade'),
    )
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('restrict'),
    )
    .addColumn('school_id', 'uuid', (col) =>
      col.notNull().references('schools.id').onDelete('restrict'),
    )
    .addColumn('registered_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('source', 'varchar(20)', (col) => col.notNull())
    // Set by migration 202612040002 when the student came from a bulk upload.
    .addColumn('bulk_upload_id', 'uuid')
    .addColumn('bulk_upload_row', 'integer')
    .addColumn('request_id', 'uuid')
    .addColumn('activation_email_status', 'varchar(20)', (col) =>
      col.notNull().defaultTo('PENDING'),
    )
    .addColumn('activation_sms_status', 'varchar(20)', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('activation_last_sent_at', 'timestamptz')
    .addColumn('activation_send_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_school_student_registrations_source',
      sql`source in ('MANUAL', 'BULK_UPLOAD')`,
    )
    .addCheckConstraint(
      'ck_school_student_registrations_email_status',
      sql`activation_email_status in ('PENDING', 'SENT', 'FAILED', 'NOT_SENT')`,
    )
    .addCheckConstraint(
      'ck_school_student_registrations_sms_status',
      sql`activation_sms_status in ('PENDING', 'SENT', 'FAILED', 'NOT_SENT')`,
    )
    .addCheckConstraint(
      'ck_school_student_registrations_bulk',
      sql`(source = 'BULK_UPLOAD') = (bulk_upload_id is not null)`,
    )
    .execute();
  await db.schema
    .createIndex('uq_school_student_registrations_request')
    .on('school_student_registrations')
    .columns(['organization_id', 'school_id', 'request_id'])
    .unique()
    .where(sql.ref('request_id'), 'is not', null)
    .execute();
  await db.schema
    .createIndex('ix_school_student_registrations_school')
    .on('school_student_registrations')
    .columns(['organization_id', 'school_id', 'created_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'school_student_registrations');

  await db.schema
    .createTable('guardian_consents')
    .addColumn('student_id', 'uuid', (col) =>
      col.primaryKey().references('student_profiles.user_id').onDelete('cascade'),
    )
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('restrict'),
    )
    .addColumn('status', 'varchar(20)', (col) => col.notNull())
    .addColumn('guardian_email', 'varchar(254)')
    .addColumn('guardian_mobile', 'varchar(20)')
    // Recorded when consent is given (by the student's own session, at first sign-in).
    .addColumn('given_at', 'timestamptz')
    .addColumn('given_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('guardian_name', 'varchar(100)')
    .addColumn('guardian_relationship', 'varchar(30)')
    .addColumn('consent_version', 'varchar(20)')
    .addColumn('given_ip', 'varchar(64)')
    .addColumn('given_user_agent', 'varchar(512)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_guardian_consents_status',
      sql`status in ('PENDING', 'GIVEN', 'NOT_REQUIRED')`,
    )
    .addCheckConstraint(
      'ck_guardian_consents_given',
      sql`(status = 'GIVEN') = (given_at is not null and guardian_name is not null
        and guardian_relationship is not null and consent_version is not null)`,
    )
    .addCheckConstraint(
      'ck_guardian_consents_guardian_email',
      sql`guardian_email is null or guardian_email = lower(guardian_email)`,
    )
    .execute();
  await withUpdatedAtTrigger(db, 'guardian_consents');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('guardian_consents').execute();
  await db.schema.dropTable('school_student_registrations').execute();
}
