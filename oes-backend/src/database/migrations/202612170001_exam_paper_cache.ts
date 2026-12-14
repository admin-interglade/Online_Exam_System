import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Distributed cache for exams (docs/caching.md, ADR 0023). Additive only, so instances of the
 * previous release keep working during a rolling deployment (they ignore the new columns).
 *
 * - `exams.config_version` / `exams.paper_version`: maintained by triggers, never by the
 *   application, so no code path can forget them. Cache keys embed them (`exam:{id}:config:v5`,
 *   `exam:{id}:paper:v12`): a change makes new requests use new keys and old entries simply expire.
 *   `paper_version` moves when what a paper is drawn from changes (template version, category,
 *   level, the exam's fixed questions); `config_version` moves on any other exam change.
 * - `exam_paper_snapshots`: the durable, immutable paper (question order, sections, marks and the
 *   student-visible content: stem, type, options without correctness). Redis only ever holds a
 *   copy. COMMON = one paper shared by every student (fixed-question exams); STUDENT = one
 *   student's randomized paper, pre-generated before the exam or composed at start, consumed by
 *   exactly one attempt.
 * - `exam_attempts.paper_snapshot_id`: the paper an attempt uses, so a resume or a cache miss can
 *   never produce a different paper. Null for attempts started before this migration.
 * - `exam_cache_prewarm_runs`: one pre-warming run per exam and paper version, with the counts
 *   the operations team reviews before the exam opens.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table exams
      add column config_version integer not null default 1,
      add column paper_version integer not null default 1,
      add constraint ck_exams_cache_versions check (config_version >= 1 and paper_version >= 1)
  `.execute(db);

  await sql`
    create function exams_bump_cache_versions() returns trigger language plpgsql as $$
    begin
      if new.template_version_id is distinct from old.template_version_id
        or new.category_id is distinct from old.category_id
        or new.exam_level_id is distinct from old.exam_level_id then
        new.paper_version := old.paper_version + 1;
      end if;
      if (to_jsonb(new) - 'config_version' - 'paper_version' - 'updated_at' - 'updated_by')
          is distinct from
         (to_jsonb(old) - 'config_version' - 'paper_version' - 'updated_at' - 'updated_by') then
        new.config_version := old.config_version + 1;
      end if;
      return new;
    end
    $$
  `.execute(db);
  await sql`
    create trigger trg_exams_cache_versions before update on exams
    for each row execute function exams_bump_cache_versions()
  `.execute(db);

  await sql`
    create function exam_questions_bump_paper_version() returns trigger language plpgsql as $$
    begin
      update exams set paper_version = paper_version + 1
       where id in (
         select (case when tg_op = 'DELETE' then old.exam_id else new.exam_id end)
         union
         select old.exam_id where tg_op = 'UPDATE'
       );
      return null;
    end
    $$
  `.execute(db);
  await sql`
    create trigger trg_exam_questions_paper_version
    after insert or update or delete on exam_questions
    for each row execute function exam_questions_bump_paper_version()
  `.execute(db);

  await db.schema
    .createTable('exam_paper_snapshots')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('restrict'),
    )
    .addColumn('exam_id', 'uuid', (col) => col.notNull().references('exams.id').onDelete('cascade'))
    .addColumn('paper_version', 'integer', (col) => col.notNull())
    .addColumn('scope', 'text', (col) => col.notNull())
    .addColumn('student_id', 'uuid', (col) => col.references('users.id').onDelete('cascade'))
    .addColumn('attempt_id', 'uuid', (col) =>
      col.references('exam_attempts.id').onDelete('set null'),
    )
    .addColumn('source', 'text', (col) => col.notNull())
    .addColumn('questions', 'jsonb', (col) => col.notNull())
    .addColumn('content', 'jsonb', (col) => col.notNull())
    .addColumn('question_count', 'integer', (col) => col.notNull())
    .addColumn('content_bytes', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('consumed_at', 'timestamptz')
    .addCheckConstraint('ck_exam_paper_snapshots_scope', sql`scope in ('COMMON', 'STUDENT')`)
    .addCheckConstraint('ck_exam_paper_snapshots_source', sql`source in ('PREWARM', 'START')`)
    .addCheckConstraint(
      'ck_exam_paper_snapshots_owner',
      sql`(scope = 'COMMON' and student_id is null and attempt_id is null and consumed_at is null)
          or (scope = 'STUDENT' and student_id is not null)`,
    )
    .addCheckConstraint(
      'ck_exam_paper_snapshots_values',
      sql`paper_version >= 1 and question_count >= 1 and content_bytes >= 0`,
    )
    .execute();
  // One shared paper per exam and version; one unconsumed pre-generated paper per student.
  await sql`
    create unique index uq_exam_paper_snapshots_common on exam_paper_snapshots (exam_id, paper_version)
    where scope = 'COMMON'
  `.execute(db);
  await sql`
    create unique index uq_exam_paper_snapshots_pending on exam_paper_snapshots
      (exam_id, paper_version, student_id)
    where scope = 'STUDENT' and consumed_at is null
  `.execute(db);
  await sql`
    create unique index uq_exam_paper_snapshots_attempt on exam_paper_snapshots (attempt_id)
    where attempt_id is not null
  `.execute(db);
  await sql`
    create index ix_exam_paper_snapshots_exam on exam_paper_snapshots (exam_id, paper_version, scope)
  `.execute(db);

  // Immutable once written: only the one-time consumption (attempt_id, consumed_at) may change.
  await sql`
    create function exam_paper_snapshots_immutable() returns trigger language plpgsql as $$
    begin
      if new.questions is distinct from old.questions
        or new.content is distinct from old.content
        or new.exam_id is distinct from old.exam_id
        or new.paper_version is distinct from old.paper_version
        or new.scope is distinct from old.scope
        or new.student_id is distinct from old.student_id
        or (old.consumed_at is not null and new.consumed_at is distinct from old.consumed_at)
        or (old.attempt_id is not null and new.attempt_id is not null
            and new.attempt_id is distinct from old.attempt_id) then
        raise exception 'exam paper snapshots are immutable' using errcode = 'check_violation';
      end if;
      return new;
    end
    $$
  `.execute(db);
  await sql`
    create trigger trg_exam_paper_snapshots_immutable before update on exam_paper_snapshots
    for each row execute function exam_paper_snapshots_immutable()
  `.execute(db);

  await sql`
    alter table exam_attempts
      add column paper_snapshot_id uuid references exam_paper_snapshots (id) on delete restrict
  `.execute(db);

  await db.schema
    .createTable('exam_cache_prewarm_runs')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('restrict'),
    )
    .addColumn('exam_id', 'uuid', (col) => col.notNull().references('exams.id').onDelete('cascade'))
    .addColumn('paper_version', 'integer', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('expected_papers', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('generated_papers', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('cached_papers', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('failed_papers', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('payload_bytes', 'bigint', (col) => col.notNull().defaultTo(0))
    .addColumn('redis_used_memory_bytes', 'bigint')
    .addColumn('failure_reason', 'text')
    .addColumn('failures', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('attempt_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('lease_until', 'timestamptz')
    .addColumn('next_attempt_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('requested_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('started_at', 'timestamptz')
    .addColumn('finished_at', 'timestamptz')
    .addColumn('duration_ms', 'integer')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_exam_cache_prewarm_runs_version', ['exam_id', 'paper_version'])
    .addCheckConstraint(
      'ck_exam_cache_prewarm_runs_status',
      sql`status in ('PENDING', 'RUNNING', 'READY', 'INCOMPLETE', 'FAILED')`,
    )
    .addCheckConstraint(
      'ck_exam_cache_prewarm_runs_counts',
      sql`expected_papers >= 0 and generated_papers >= 0 and cached_papers >= 0
          and failed_papers >= 0 and attempt_count >= 0 and payload_bytes >= 0`,
    )
    .execute();
  await sql`
    create index ix_exam_cache_prewarm_runs_due on exam_cache_prewarm_runs (next_attempt_at)
    where status in ('PENDING', 'INCOMPLETE', 'FAILED', 'RUNNING')
  `.execute(db);
  await withUpdatedAtTrigger(db, 'exam_cache_prewarm_runs');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('exam_cache_prewarm_runs').execute();
  await sql`alter table exam_attempts drop column paper_snapshot_id`.execute(db);
  await db.schema.dropTable('exam_paper_snapshots').execute();
  await sql`drop function exam_paper_snapshots_immutable()`.execute(db);
  await sql`drop trigger trg_exam_questions_paper_version on exam_questions`.execute(db);
  await sql`drop function exam_questions_bump_paper_version()`.execute(db);
  await sql`drop trigger trg_exams_cache_versions on exams`.execute(db);
  await sql`drop function exams_bump_cache_versions()`.execute(db);
  await sql`
    alter table exams
      drop constraint ck_exams_cache_versions,
      drop column paper_version,
      drop column config_version
  `.execute(db);
}
