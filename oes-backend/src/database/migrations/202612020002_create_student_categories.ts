import { type Kysely, sql } from 'kysely';

/**
 * Creates `student_categories` (owned by the student-categories module). Each active category
 * applies to an inclusive age range AND an inclusive grade range; registration assigns the
 * single category whose ranges contain the student's age and grade.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('student_categories')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('code', 'varchar(50)', (col) => col.notNull())
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .addColumn('min_age', 'smallint', (col) => col.notNull())
    .addColumn('max_age', 'smallint', (col) => col.notNull())
    .addColumn('min_grade', 'smallint', (col) => col.notNull())
    .addColumn('max_grade', 'smallint', (col) => col.notNull())
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_student_categories_organization_code', ['organization_id', 'code'])
    .addCheckConstraint('ck_student_categories_age_range', sql`min_age >= 0 and min_age <= max_age`)
    .addCheckConstraint(
      'ck_student_categories_grade_range',
      sql`min_grade >= 1 and min_grade <= max_grade`,
    )
    .execute();

  await db.schema
    .createIndex('ix_student_categories_organization_active')
    .on('student_categories')
    .columns(['organization_id', 'is_active'])
    .execute();

  await sql`
    create trigger trg_student_categories_updated_at before update on student_categories
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('student_categories').execute();
}
