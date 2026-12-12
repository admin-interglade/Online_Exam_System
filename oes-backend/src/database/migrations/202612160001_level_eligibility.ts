import { type Kysely, sql } from 'kysely';

import { organizationColumn, timestamps, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Next-level eligibility (docs/level-eligibility-api.md):
 * - `exam_level_eligibilities`: one row per (student, target exam), created automatically when a
 *   student's published, QUALIFIED evaluation of a level names a next level that has an exam, or
 *   by an administrator (origin ADMIN). Unique per student and target exam, so reprocessing never
 *   duplicates it.
 * - `exams.fee_required_for_first_attempt`: lets an exam of level 2 or higher charge an exam fee
 *   before the first attempt (Level 1 and existing exams behave as before).
 * - `exam_attempts.rules_snapshot`: the rules (template version, scoring, pass and progression
 *   criteria, policies, question pool) captured when the attempt starts, so later template edits
 *   never change a running or finished attempt.
 * - A default active `LEVEL_ELIGIBILITY` email template for every organization.
 */
const SUBJECT = 'You have qualified for {{levelName}}: {{examName}}';
const TEXT = `Hello {{studentName}},

Congratulations! You have qualified for {{levelName}}.

Exam: {{examName}}
Date: {{examDate}}
Time: {{examTime}}
Duration: {{durationMinutes}} minutes

Please complete the system compatibility check before starting. Sign in and open the exam from your student dashboard.`;
const HTML = `<p>Hello {{studentName}},</p>
<p>Congratulations! You have qualified for <strong>{{levelName}}</strong>.</p>
<ul>
<li>Exam: <strong>{{examName}}</strong></li>
<li>Date: {{examDate}}</li>
<li>Time: {{examTime}}</li>
<li>Duration: {{durationMinutes}} minutes</li>
</ul>
<p>Please complete the system compatibility check before starting.</p>
<p>Sign in and open the exam from your student dashboard.</p>`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('exam_level_eligibilities')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('source_exam_id', 'uuid', (col) => col.references('exams.id').onDelete('restrict'))
    .addColumn('source_attempt_id', 'uuid', (col) =>
      col.references('exam_attempts.id').onDelete('set null'),
    )
    .addColumn('source_level_id', 'uuid', (col) =>
      col.references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('target_exam_id', 'uuid', (col) =>
      col.notNull().references('exams.id').onDelete('restrict'),
    )
    .addColumn('target_level_id', 'uuid', (col) =>
      col.notNull().references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('ELIGIBLE'))
    .addColumn('origin', 'text', (col) => col.notNull().defaultTo('QUALIFICATION'))
    .addColumn('qualified_at', 'timestamptz')
    .addColumn('published_at', 'timestamptz')
    .addColumn('expires_at', 'timestamptz')
    .addColumn('notified_at', 'timestamptz')
    .addColumn('reason', 'varchar(500)')
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .$call(timestamps)
    // The guarantee: reprocessing a published result never creates a second eligibility.
    .addUniqueConstraint('uq_exam_level_eligibilities_student_target', [
      'student_id',
      'target_exam_id',
    ])
    .addCheckConstraint(
      'ck_exam_level_eligibilities_status',
      sql`status in ('PENDING', 'ELIGIBLE', 'NOT_ELIGIBLE', 'EXPIRED', 'USED')`,
    )
    .addCheckConstraint(
      'ck_exam_level_eligibilities_origin',
      sql`origin in ('QUALIFICATION', 'ADMIN')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_level_eligibilities_target_status')
    .on('exam_level_eligibilities')
    .columns(['target_exam_id', 'status'])
    .execute();
  await db.schema
    .createIndex('ix_exam_level_eligibilities_student')
    .on('exam_level_eligibilities')
    .columns(['student_id', 'status'])
    .execute();
  await db.schema
    .createIndex('ix_exam_level_eligibilities_source_attempt')
    .on('exam_level_eligibilities')
    .column('source_attempt_id')
    .execute();
  await withUpdatedAtTrigger(db, 'exam_level_eligibilities');

  await sql`
    alter table exams
      add column fee_required_for_first_attempt boolean not null default false
  `.execute(db);
  await sql`alter table exam_attempts add column rules_snapshot jsonb`.execute(db);

  await sql`
    insert into email_templates (organization_id, name, event_type, language)
    select o.id, 'Next level eligibility', 'LEVEL_ELIGIBILITY', 'en'
    from organizations o
    where not exists (
      select 1 from email_templates t
      where t.organization_id = o.id and t.event_type = 'LEVEL_ELIGIBILITY' and t.language = 'en'
    )
  `.execute(db);
  await sql`
    insert into email_template_versions
      (template_id, version, subject, html_body, text_body, status, activated_at)
    select t.id, 1, ${SUBJECT}, ${HTML}, ${TEXT}, 'ACTIVE', now()
    from email_templates t
    where t.event_type = 'LEVEL_ELIGIBILITY' and t.language = 'en'
      and not exists (select 1 from email_template_versions v where v.template_id = t.id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from email_notifications where event_type = 'LEVEL_ELIGIBILITY'`.execute(db);
  await sql`
    delete from email_template_versions where template_id in (
      select id from email_templates where event_type = 'LEVEL_ELIGIBILITY')
  `.execute(db);
  await sql`delete from email_templates where event_type = 'LEVEL_ELIGIBILITY'`.execute(db);
  await sql`alter table exam_attempts drop column rules_snapshot`.execute(db);
  await sql`alter table exams drop column fee_required_for_first_attempt`.execute(db);
  await db.schema.dropTable('exam_level_eligibilities').execute();
}
