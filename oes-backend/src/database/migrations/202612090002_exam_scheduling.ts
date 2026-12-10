import { type Kysely, sql } from 'kysely';

import { organizationColumn, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Exam scheduling (ADR 0021): events, time slots, slot assignment and the schedule-change log.
 *
 * - An "exam event" is a row of `exams`. It gains the slot allocation mode and the cancellation
 *   data, and its status check accepts `CANCELLED`.
 * - `exam_slots`: optional time slots of an exam, each with a capacity. The number of students
 *   in a slot is never stored: it is counted from `exam_registrations` while the slot row is
 *   locked, so concurrent bookings cannot exceed the capacity.
 * - `exam_registrations` gains the booked slot and who made the booking.
 * - `exam_schedule_changes`: append-only log of schedule changes, kept for audit.
 * - Two permissions: `exam-slots:assign` (central and school admins) and `exam-slots:select`
 *   (students). They are mirrored in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  [
    'exam-slots:assign',
    'Assign eligible students to exam slots (school admins: own school only)',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN', 'SCHOOL_ADMIN'],
  ],
  ['exam-slots:select', 'Choose an exam slot for oneself', ['STUDENT']],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- exams ---------------------------------------------------------------------------------
  await db.schema
    .alterTable('exams')
    .addColumn('allocation_mode', 'text', (col) => col.notNull().defaultTo('ADMIN_ASSIGNED'))
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('cancelled_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('cancel_reason', 'varchar(500)')
    .execute();
  await sql`
    alter table exams add constraint ck_exams_allocation_mode
      check (allocation_mode in ('ADMIN_ASSIGNED', 'SELF_SELECT'))
  `.execute(db);
  await sql`alter table exams drop constraint ck_exams_status`.execute(db);
  await sql`
    alter table exams add constraint ck_exams_status
      check (status in ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'CLOSED', 'ARCHIVED', 'CANCELLED'))
  `.execute(db);
  await sql`
    alter table exams add constraint ck_exams_cancelled
      check (status <> 'CANCELLED' or cancelled_at is not null)
  `.execute(db);

  // --- exam_slots ----------------------------------------------------------------------------
  await db.schema
    .createTable('exam_slots')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('label', 'varchar(100)')
    .addColumn('starts_at', 'timestamptz', (col) => col.notNull())
    .addColumn('ends_at', 'timestamptz', (col) => col.notNull())
    .addColumn('capacity', 'integer', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('OPEN'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addCheckConstraint('ck_exam_slots_status', sql`status in ('OPEN', 'CANCELLED')`)
    .addCheckConstraint('ck_exam_slots_window', sql`ends_at > starts_at`)
    .addCheckConstraint('ck_exam_slots_capacity', sql`capacity between 1 and 1000000`)
    .execute();
  await db.schema
    .createIndex('ix_exam_slots_exam_starts')
    .on('exam_slots')
    .columns(['exam_id', 'starts_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'exam_slots');

  // --- exam_registrations --------------------------------------------------------------------
  await db.schema
    .alterTable('exam_registrations')
    .addColumn('slot_id', 'uuid', (col) => col.references('exam_slots.id').onDelete('restrict'))
    .addColumn('slot_assigned_at', 'timestamptz')
    .addColumn('slot_assigned_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('slot_assigned_via', 'text')
    .execute();
  await sql`
    alter table exam_registrations add constraint ck_exam_registrations_slot_via
      check (slot_assigned_via is null or slot_assigned_via in ('ADMIN', 'SCHOOL', 'STUDENT'))
  `.execute(db);
  await sql`
    create index ix_exam_registrations_slot on exam_registrations (slot_id)
      where slot_id is not null
  `.execute(db);

  // --- exam_schedule_changes -----------------------------------------------------------------
  await db.schema
    .createTable('exam_schedule_changes')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('before', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('after', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('reason', 'varchar(500)')
    .addColumn('affected_students', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('changed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('changed_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_exam_schedule_changes_kind',
      sql`kind in ('SCHEDULED', 'RESCHEDULED', 'CANCELLED', 'SLOT_CHANGED')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_schedule_changes_exam')
    .on('exam_schedule_changes')
    .columns(['exam_id', 'changed_at'])
    .execute();

  // --- permissions ---------------------------------------------------------------------------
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
  await db.schema.dropTable('exam_schedule_changes').execute();
  await sql`drop index if exists ix_exam_registrations_slot`.execute(db);
  await sql`
    alter table exam_registrations drop constraint if exists ck_exam_registrations_slot_via
  `.execute(db);
  await db.schema
    .alterTable('exam_registrations')
    .dropColumn('slot_assigned_via')
    .dropColumn('slot_assigned_by')
    .dropColumn('slot_assigned_at')
    .dropColumn('slot_id')
    .execute();
  await db.schema.dropTable('exam_slots').execute();
  // Exams cancelled by this migration's feature go back to a status the old check accepts.
  await sql`update exams set status = 'ARCHIVED' where status = 'CANCELLED'`.execute(db);
  await sql`alter table exams drop constraint if exists ck_exams_cancelled`.execute(db);
  await sql`alter table exams drop constraint ck_exams_status`.execute(db);
  await sql`
    alter table exams add constraint ck_exams_status
      check (status in ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'CLOSED', 'ARCHIVED'))
  `.execute(db);
  await sql`alter table exams drop constraint if exists ck_exams_allocation_mode`.execute(db);
  await db.schema
    .alterTable('exams')
    .dropColumn('cancel_reason')
    .dropColumn('cancelled_by')
    .dropColumn('cancelled_at')
    .dropColumn('allocation_mode')
    .execute();
}
