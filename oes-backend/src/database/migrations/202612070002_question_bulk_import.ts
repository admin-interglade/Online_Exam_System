import { type Kysely, sql } from 'kysely';

import { organizationColumn } from '../migration-helpers.js';

/**
 * Bulk question import (epic 55).
 *
 * - `questions.review_status`: DRAFT | PENDING_REVIEW | APPROVED | REJECTED. Existing questions
 *   (and ones made one at a time) default to APPROVED, so current behaviour is unchanged;
 *   imported questions start as PENDING_REVIEW. `is_active` stays the ACTIVE/ARCHIVED flag.
 * - A trigger refuses to put a question that is not APPROVED into an exam paper, so an
 *   unreviewed import can never be served whatever code calls the database.
 * - `question_imports` (one row per import, found again by file checksum so a repeated upload
 *   returns the earlier result) and `question_import_rows` (row-level results, the source of
 *   the error report).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('questions')
    .addColumn('review_status', 'text', (col) => col.notNull().defaultTo('APPROVED'))
    .execute();
  await sql`
    alter table questions add constraint ck_questions_review_status
      check (review_status in ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'))
  `.execute(db);
  await sql`
    create index ix_questions_organization_review_status
      on questions (organization_id, review_status) where review_status <> 'APPROVED'
  `.execute(db);

  await sql`
    create function enforce_exam_question_approved() returns trigger as $$
    begin
      if not exists (
        select 1 from questions where id = new.question_id and review_status = 'APPROVED'
      ) then
        raise exception 'question % is not approved and cannot be used in an exam', new.question_id
          using errcode = '23514', constraint = 'ck_exam_questions_question_approved';
      end if;
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger trg_exam_questions_approved before insert or update of question_id
      on exam_questions for each row execute function enforce_exam_question_approved()
  `.execute(db);

  await db.schema
    .createTable('question_imports')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('file_name', 'varchar(200)', (col) => col.notNull())
    .addColumn('file_format', 'varchar(4)', (col) => col.notNull())
    .addColumn('file_sha256', 'char(64)', (col) => col.notNull())
    // Empty string when no image ZIP was sent, so the unique key below needs no special case.
    .addColumn('images_sha256', 'char(64)', (col) => col.notNull().defaultTo(''))
    .addColumn('outcome', 'text', (col) => col.notNull())
    .addColumn('total_rows', 'integer', (col) => col.notNull())
    .addColumn('imported_count', 'integer', (col) => col.notNull())
    .addColumn('failed_count', 'integer', (col) => col.notNull())
    .addColumn('exact_duplicate_count', 'integer', (col) => col.notNull())
    .addColumn('similar_duplicate_count', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_question_imports_outcome',
      sql`outcome in ('SUCCESS', 'PARTIAL', 'FAILED')`,
    )
    .execute();
  // A repeated upload of the same files shortly after a successful import returns that import.
  await db.schema
    .createIndex('ix_question_imports_files')
    .on('question_imports')
    .columns(['organization_id', 'file_sha256', 'images_sha256', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_question_imports_organization_created')
    .on('question_imports')
    .columns(['organization_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('question_import_rows')
    .addColumn('import_id', 'uuid', (col) =>
      col.notNull().references('question_imports.id').onDelete('cascade'),
    )
    .addColumn('row_number', 'integer', (col) => col.notNull())
    .addColumn('question_text', 'varchar(300)')
    .addColumn('category', 'varchar(100)')
    .addColumn('complexity', 'varchar(20)')
    .addColumn('answer_type', 'varchar(20)')
    .addColumn('validation', 'varchar(10)', (col) => col.notNull())
    .addColumn('duplicate', 'varchar(10)', (col) => col.notNull())
    .addColumn('duplicate_reason', 'varchar(500)')
    .addColumn('action', 'varchar(10)', (col) => col.notNull())
    .addColumn('review_status', 'varchar(20)')
    .addColumn('question_id', 'uuid', (col) => col.references('questions.id').onDelete('set null'))
    .addColumn('issues', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addPrimaryKeyConstraint('pk_question_import_rows', ['import_id', 'row_number'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('question_import_rows').execute();
  await db.schema.dropTable('question_imports').execute();
  await sql`drop trigger if exists trg_exam_questions_approved on exam_questions`.execute(db);
  await sql`drop function if exists enforce_exam_question_approved()`.execute(db);
  await sql`drop index if exists ix_questions_organization_review_status`.execute(db);
  await sql`alter table questions drop constraint if exists ck_questions_review_status`.execute(db);
  await db.schema.alterTable('questions').dropColumn('review_status').execute();
}
