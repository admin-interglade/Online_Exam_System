import { type Kysely, sql } from 'kysely';

/**
 * Student category management (Portal Admin, epic 52).
 *
 * - `student_categories.age_cutoff_date`: the date a category's ages are counted on. Stored and
 *   returned as configured; no age calculation uses it until the business rule is confirmed.
 * - `exams.age_min` / `age_max`: optional age limits of one exam (R20-R22). They narrow the
 *   exam's category range and are checked in the public eligibility check. Both set or both null.
 * - An index so linked-student counts and "is this category in use" checks stay cheap.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('student_categories').addColumn('age_cutoff_date', 'date').execute();

  await db.schema
    .alterTable('exams')
    .addColumn('age_min', 'smallint')
    .addColumn('age_max', 'smallint')
    .execute();
  await sql`
    alter table exams add constraint ck_exams_age_range check (
      (age_min is null and age_max is null)
      or (age_min is not null and age_max is not null and age_min >= 0 and age_min <= age_max)
    )
  `.execute(db);

  await sql`
    create index if not exists ix_student_profiles_category_id
      on student_profiles (category_id) where category_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_student_profiles_category_id`.execute(db);
  await sql`alter table exams drop constraint if exists ck_exams_age_range`.execute(db);
  await db.schema.alterTable('exams').dropColumn('age_max').dropColumn('age_min').execute();
  await db.schema.alterTable('student_categories').dropColumn('age_cutoff_date').execute();
}
