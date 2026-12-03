import { type Kysely, sql } from 'kysely';

import {
  auditColumns,
  organizationColumn,
  timestamps,
  withUpdatedAtTrigger,
} from '../migration-helpers.js';

/**
 * Student dashboard (R18) and notification centre support.
 *
 * - `practice_attempts`: one practice-test sitting. It counts toward the daily limit once it is
 *   COMPLETED, on the day (organization time zone) it was completed. The limit itself is the
 *   `practice.daily-limit` system setting, never a constant in code.
 * - `notifications`: messages addressed to ONE user, with a category, an optional in-app link and
 *   a per-row read state. Created by backend events (`NotificationPublisher`).
 * - `announcements`: messages addressed to an audience (a role, optionally one school). They have
 *   no per-user read state, so the dashboard reports `read: null` for them.
 *
 * Everything else the dashboard shows comes from existing tables.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- practice_attempts ----------------------------------------------------------------------
  await db.schema
    .createTable('practice_attempts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('cascade'),
    )
    .addColumn('exam_level_id', 'uuid', (col) =>
      col.references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('title', 'varchar(200)')
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('IN_PROGRESS'))
    .addColumn('started_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('completed_at', 'timestamptz')
    .addColumn('total_questions', 'integer')
    .addColumn('correct_count', 'integer')
    .addColumn('score_percentage', 'numeric(5, 2)')
    .$call(timestamps)
    .addCheckConstraint(
      'ck_practice_attempts_status',
      sql`status in ('IN_PROGRESS', 'COMPLETED', 'ABANDONED')`,
    )
    .addCheckConstraint(
      'ck_practice_attempts_completed',
      sql`status <> 'COMPLETED' or completed_at is not null`,
    )
    .addCheckConstraint(
      'ck_practice_attempts_score',
      sql`score_percentage is null or score_percentage between 0 and 100`,
    )
    .addCheckConstraint(
      'ck_practice_attempts_counts',
      sql`(total_questions is null or total_questions >= 0)
        and (correct_count is null or correct_count >= 0)`,
    )
    .execute();
  // Daily usage and "latest practice result": both read a student's completed attempts by time.
  await sql`
    create index ix_practice_attempts_student_completed_at
      on practice_attempts (student_id, completed_at desc)
      where status = 'COMPLETED'
  `.execute(db);
  await db.schema
    .createIndex('ix_practice_attempts_organization_school')
    .on('practice_attempts')
    .columns(['organization_id', 'school_id'])
    .execute();
  await db.schema
    .createIndex('ix_practice_attempts_exam_level_id')
    .on('practice_attempts')
    .column('exam_level_id')
    .execute();
  await withUpdatedAtTrigger(db, 'practice_attempts');

  // --- notifications (one recipient) ----------------------------------------------------------
  await db.schema
    .createTable('notifications')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('category', 'text', (col) => col.notNull())
    .addColumn('title', 'varchar(200)', (col) => col.notNull())
    .addColumn('message', 'text', (col) => col.notNull())
    // In-app path of the related screen, e.g. "/app/student". Never an external URL.
    .addColumn('link', 'varchar(500)')
    .addColumn('read_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_notifications_category',
      sql`category in ('PAYMENT', 'EXAM_SCHEDULE', 'RESULT', 'STUDY_MATERIAL', 'REATTEMPT_REMINDER')`,
    )
    .addCheckConstraint('ck_notifications_title_not_blank', sql`btrim(title) <> ''`)
    .addCheckConstraint(
      'ck_notifications_link',
      sql`link is null or (left(link, 1) = '/' and left(link, 2) <> '//'
        and left(link, 2) <> ('/' || chr(92)) and link !~ '[[:cntrl:]]')`,
    )
    .execute();
  // History, newest first, optionally one category (stable order: created_at, id).
  await db.schema
    .createIndex('ix_notifications_user_created_at')
    .on('notifications')
    .columns(['user_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_notifications_user_category_created_at')
    .on('notifications')
    .columns(['user_id', 'category', 'created_at'])
    .execute();
  // The bell's unread count.
  await sql`
    create index ix_notifications_user_unread on notifications (user_id) where read_at is null
  `.execute(db);
  await db.schema
    .createIndex('ix_notifications_organization_id')
    .on('notifications')
    .column('organization_id')
    .execute();

  // --- announcements (an audience) ------------------------------------------------------------
  await db.schema
    .createTable('announcements')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    // Null = every school of the organization.
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('cascade'))
    .addColumn('audience_role', 'text', (col) => col.notNull().defaultTo('STUDENT'))
    .addColumn('title', 'varchar(200)', (col) => col.notNull())
    .addColumn('message', 'text', (col) => col.notNull())
    // Null = a draft: never shown.
    .addColumn('published_at', 'timestamptz')
    .addColumn('expires_at', 'timestamptz')
    .$call(auditColumns)
    .addCheckConstraint(
      'ck_announcements_audience',
      sql`audience_role in ('ALL', 'STUDENT', 'SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN')`,
    )
    .addCheckConstraint('ck_announcements_title_not_blank', sql`btrim(title) <> ''`)
    .addCheckConstraint(
      'ck_announcements_window',
      sql`expires_at is null or published_at is null or expires_at > published_at`,
    )
    .execute();
  await sql`
    create index ix_announcements_audience_published
      on announcements (organization_id, audience_role, published_at desc)
      where published_at is not null
  `.execute(db);
  await db.schema
    .createIndex('ix_announcements_school_id')
    .on('announcements')
    .column('school_id')
    .execute();
  await withUpdatedAtTrigger(db, 'announcements');

  // --- indexes on existing tables that the dashboard reads -------------------------------------
  // Latest PUBLISHED result per student (ix_results_student_id is by computed_at, not publication).
  await sql`
    create index ix_results_student_published
      on results (student_id, published_at desc)
      where status = 'PUBLISHED'
  `.execute(db);
  // Next upcoming exam for a category: PUBLISHED exams ordered by start.
  await sql`
    create index ix_exams_category_published_starts_at
      on exams (organization_id, category_id, starts_at)
      where status = 'PUBLISHED'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_exams_category_published_starts_at`.execute(db);
  await sql`drop index if exists ix_results_student_published`.execute(db);
  await db.schema.dropTable('announcements').execute();
  await db.schema.dropTable('notifications').execute();
  await db.schema.dropTable('practice_attempts').execute();
}
