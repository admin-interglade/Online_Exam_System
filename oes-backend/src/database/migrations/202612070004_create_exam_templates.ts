import { type Kysely, sql } from 'kysely';

import { auditColumns, organizationColumn, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Exam templates (ADR 0020): the structure an exam of one category and level follows.
 *
 * - `exam_templates`: the identity of a template. `latest_version` / `published_version` point
 *   at its newest version and its newest PUBLISHED version, so lists need no sub-query.
 * - `exam_template_versions`: one complete configuration per version (name, category, level,
 *   type, duration, navigation, marking, passing and progression criteria). A template has at
 *   most one DRAFT version; a PUBLISHED version is a frozen snapshot.
 * - `exam_template_sections`: the ordered sections of one version.
 * - Triggers refuse to change or delete a PUBLISHED version or its sections, so a published
 *   version stays locked whatever code calls the database.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('exam_templates')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('latest_version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('published_version', 'integer')
    .$call(auditColumns)
    .addCheckConstraint(
      'ck_exam_templates_versions',
      sql`latest_version >= 1 and (published_version is null or published_version between 1 and latest_version)`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_templates_organization_updated')
    .on('exam_templates')
    .columns(['organization_id', 'updated_at'])
    .execute();
  await withUpdatedAtTrigger(db, 'exam_templates');

  await db.schema
    .createTable('exam_template_versions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('template_id', 'uuid', (col) =>
      col.notNull().references('exam_templates.id').onDelete('cascade'),
    )
    .addColumn('version_number', 'integer', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('DRAFT'))
    .addColumn('name', 'varchar(200)', (col) => col.notNull())
    .addColumn('category_id', 'uuid', (col) =>
      col.notNull().references('student_categories.id').onDelete('restrict'),
    )
    .addColumn('exam_level_id', 'uuid', (col) =>
      col.notNull().references('exam_levels.id').onDelete('restrict'),
    )
    .addColumn('template_type', 'text', (col) => col.notNull())
    .addColumn('duration_minutes', 'integer', (col) => col.notNull())
    .addColumn('navigation_mode', 'text', (col) => col.notNull())
    .addColumn('negative_marking_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    // Marks deducted for each wrong answer; set exactly when negative marking is enabled.
    .addColumn('negative_marks', 'numeric(6, 2)')
    .addColumn('overall_pass_percentage', 'numeric(5, 2)')
    .addColumn('progression_type', 'text', (col) => col.notNull().defaultTo('NONE'))
    // RANK: the lowest qualifying rank (top N). PERCENTILE: the minimum percentile.
    .addColumn('progression_value', 'numeric(8, 2)')
    // The last question bank check of this draft; cleared whenever the configuration changes.
    .addColumn('validation', 'jsonb')
    .addColumn('validated_at', 'timestamptz')
    .addColumn('published_at', 'timestamptz')
    .addColumn('published_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .$call(auditColumns)
    .addUniqueConstraint('uq_exam_template_versions_template_number', [
      'template_id',
      'version_number',
    ])
    .addCheckConstraint('ck_exam_template_versions_number', sql`version_number >= 1`)
    .addCheckConstraint('ck_exam_template_versions_status', sql`status in ('DRAFT', 'PUBLISHED')`)
    .addCheckConstraint(
      'ck_exam_template_versions_type',
      sql`template_type in ('PRACTICE', 'ACTUAL')`,
    )
    .addCheckConstraint(
      'ck_exam_template_versions_navigation',
      sql`navigation_mode in ('FREE', 'LOCKED_SEQUENTIAL')`,
    )
    .addCheckConstraint(
      'ck_exam_template_versions_duration',
      sql`duration_minutes between 1 and 1440`,
    )
    .addCheckConstraint(
      'ck_exam_template_versions_negative_marks',
      sql`(negative_marking_enabled and negative_marks > 0)
        or (not negative_marking_enabled and negative_marks is null)`,
    )
    .addCheckConstraint(
      'ck_exam_template_versions_pass_percentage',
      sql`overall_pass_percentage is null or overall_pass_percentage between 0 and 100`,
    )
    .addCheckConstraint(
      'ck_exam_template_versions_progression',
      sql`(progression_type = 'NONE' and progression_value is null)
        or (progression_type = 'RANK' and progression_value >= 1
          and progression_value = trunc(progression_value))
        or (progression_type = 'PERCENTILE' and progression_value > 0
          and progression_value <= 100)`,
    )
    .addCheckConstraint(
      'ck_exam_template_versions_published',
      sql`status <> 'PUBLISHED' or published_at is not null`,
    )
    .execute();
  // At most one draft per template: a new version is refused while one is being edited.
  await sql`
    create unique index uq_exam_template_versions_one_draft
      on exam_template_versions (template_id) where status = 'DRAFT'
  `.execute(db);
  await db.schema
    .createIndex('ix_exam_template_versions_organization_status')
    .on('exam_template_versions')
    .columns(['organization_id', 'status'])
    .execute();
  await db.schema
    .createIndex('ix_exam_template_versions_category_id')
    .on('exam_template_versions')
    .column('category_id')
    .execute();
  await db.schema
    .createIndex('ix_exam_template_versions_exam_level_id')
    .on('exam_template_versions')
    .column('exam_level_id')
    .execute();
  await withUpdatedAtTrigger(db, 'exam_template_versions');

  await db.schema
    .createTable('exam_template_sections')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('version_id', 'uuid', (col) =>
      col.notNull().references('exam_template_versions.id').onDelete('cascade'),
    )
    .addColumn('position', 'smallint', (col) => col.notNull())
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .addColumn('question_count', 'integer', (col) => col.notNull())
    // Topic names the section draws from; an empty list means any topic.
    .addColumn('topics', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    // Difficulty mix: all three set (adding up to question_count) or all null (any difficulty).
    .addColumn('easy_count', 'integer')
    .addColumn('medium_count', 'integer')
    .addColumn('hard_count', 'integer')
    .addColumn('marks_per_question', 'numeric(6, 2)', (col) => col.notNull())
    .addColumn('duration_minutes', 'integer')
    // Section cut-off: the minimum marks a student must score in this section.
    .addColumn('minimum_score', 'numeric(8, 2)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_exam_template_sections_version_position', ['version_id', 'position'])
    .addCheckConstraint('ck_exam_template_sections_position', sql`position >= 1`)
    .addCheckConstraint('ck_exam_template_sections_name', sql`btrim(name) <> ''`)
    .addCheckConstraint(
      'ck_exam_template_sections_question_count',
      sql`question_count between 1 and 200`,
    )
    .addCheckConstraint(
      'ck_exam_template_sections_difficulty',
      sql`(easy_count is null and medium_count is null and hard_count is null)
        or (easy_count >= 0 and medium_count >= 0 and hard_count >= 0
          and easy_count + medium_count + hard_count = question_count)`,
    )
    .addCheckConstraint('ck_exam_template_sections_marks', sql`marks_per_question > 0`)
    .addCheckConstraint(
      'ck_exam_template_sections_duration',
      sql`duration_minutes is null or duration_minutes between 1 and 1440`,
    )
    .addCheckConstraint(
      'ck_exam_template_sections_minimum_score',
      sql`minimum_score is null
        or (minimum_score >= 0 and minimum_score <= question_count * marks_per_question)`,
    )
    .execute();

  await sql`
    create function protect_published_exam_template_version() returns trigger as $$
    begin
      if old.status = 'PUBLISHED' then
        raise exception 'exam template version % is published and cannot be changed', old.id
          using errcode = '23514', constraint = 'ck_exam_template_versions_published_locked';
      end if;
      if tg_op = 'DELETE' then
        return old;
      end if;
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger trg_exam_template_versions_locked before update or delete
      on exam_template_versions for each row
      execute function protect_published_exam_template_version()
  `.execute(db);

  await sql`
    create function protect_published_exam_template_sections() returns trigger as $$
    declare
      target uuid;
    begin
      if tg_op = 'DELETE' then
        target := old.version_id;
      else
        target := new.version_id;
      end if;
      if exists (
        select 1 from exam_template_versions where id = target and status = 'PUBLISHED'
      ) then
        raise exception 'exam template version % is published and cannot be changed', target
          using errcode = '23514', constraint = 'ck_exam_template_sections_published_locked';
      end if;
      if tg_op = 'DELETE' then
        return old;
      end if;
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger trg_exam_template_sections_locked before insert or update or delete
      on exam_template_sections for each row
      execute function protect_published_exam_template_sections()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('exam_template_sections').execute();
  await db.schema.dropTable('exam_template_versions').execute();
  await db.schema.dropTable('exam_templates').execute();
  await sql`drop function if exists protect_published_exam_template_sections()`.execute(db);
  await sql`drop function if exists protect_published_exam_template_version()`.execute(db);
}
