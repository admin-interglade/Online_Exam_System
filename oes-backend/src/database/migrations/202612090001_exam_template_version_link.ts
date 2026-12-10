import { type Kysely, sql } from 'kysely';

/**
 * Links an exam to the exam template version it follows (ADR 0020, "exams use templates").
 *
 * - `exams.template_version_id` is optional: exams created before templates existed, or without
 *   one, keep working. It points at one `exam_template_versions` row, never at a template, so an
 *   exam keeps the exact version it was configured with when a newer version is published.
 * - The foreign key is RESTRICT: a version that exams use cannot be deleted. (Published versions
 *   are already protected by a trigger; this also covers the identity row cascading.)
 * - Only a DRAFT exam may change or clear its link. Once an exam is scheduled, published,
 *   closed or archived the link is frozen, so historical exams keep their template version
 *   whatever code calls the database.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('exams')
    .addColumn('template_version_id', 'uuid', (col) =>
      col.references('exam_template_versions.id').onDelete('restrict'),
    )
    .execute();
  await sql`
    create index ix_exams_template_version_id on exams (template_version_id)
      where template_version_id is not null
  `.execute(db);

  await sql`
    create function protect_exam_template_link() returns trigger as $$
    begin
      if old.template_version_id is not null
        and old.status <> 'DRAFT'
        and new.template_version_id is distinct from old.template_version_id then
        raise exception 'exam % is no longer a draft, so its template version is locked', old.id
          using errcode = '23514', constraint = 'ck_exams_template_version_locked';
      end if;
      return new;
    end;
    $$ language plpgsql
  `.execute(db);
  await sql`
    create trigger trg_exams_template_link_locked before update on exams for each row
      execute function protect_exam_template_link()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists trg_exams_template_link_locked on exams`.execute(db);
  await sql`drop function if exists protect_exam_template_link()`.execute(db);
  await sql`drop index if exists ix_exams_template_version_id`.execute(db);
  await db.schema.alterTable('exams').dropColumn('template_version_id').execute();
}
