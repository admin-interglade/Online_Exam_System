import { type Kysely, sql } from 'kysely';

/**
 * Creates `users` (login identity) and `student_profiles` (owned by the auth module, OES-33).
 *
 * - Email and mobile are each unique across the platform: they identify the account at login.
 * - The password is stored only as a self-describing scrypt hash, never in plain text.
 * - A student either picks a registered school (`school_id`) or types one (`school_name_other`),
 *   never both and never neither.
 * - `category_status = 'PENDING_REVIEW'` flags students whose age + grade matched no single
 *   configured category, so an admin can assign one.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('users')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('role', 'text', (col) => col.notNull())
    .addColumn('email', 'varchar(254)', (col) => col.notNull())
    .addColumn('mobile', 'varchar(16)', (col) => col.notNull())
    .addColumn('password_hash', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_users_email', ['email'])
    .addUniqueConstraint('uq_users_mobile', ['mobile'])
    .addCheckConstraint(
      'ck_users_role',
      sql`role in ('STUDENT', 'SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN')`,
    )
    .addCheckConstraint(
      'ck_users_status',
      sql`status in ('PENDING_PAYMENT', 'ACTIVE', 'SUSPENDED')`,
    )
    .addCheckConstraint('ck_users_email_lowercase', sql`email = lower(email)`)
    .execute();

  await db.schema
    .createIndex('ix_users_organization_school_created_at')
    .on('users')
    .columns(['organization_id', 'school_id', 'created_at'])
    .execute();
  await db.schema.createIndex('ix_users_school_id').on('users').column('school_id').execute();

  await sql`
    create trigger trg_users_updated_at before update on users
    for each row execute function set_updated_at()
  `.execute(db);

  await db.schema
    .createTable('student_profiles')
    .addColumn('user_id', 'uuid', (col) =>
      col.primaryKey().references('users.id').onDelete('cascade'),
    )
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('restrict'))
    .addColumn('school_name_other', 'varchar(200)')
    .addColumn('full_name', 'varchar(100)', (col) => col.notNull())
    .addColumn('date_of_birth', 'date', (col) => col.notNull())
    .addColumn('age_at_registration', 'smallint', (col) => col.notNull())
    .addColumn('grade', 'smallint', (col) => col.notNull())
    .addColumn('gender', 'text', (col) => col.notNull())
    .addColumn('parent_guardian_name', 'varchar(100)', (col) => col.notNull())
    .addColumn('address', 'varchar(500)', (col) => col.notNull())
    .addColumn('category_id', 'uuid', (col) =>
      col.references('student_categories.id').onDelete('restrict'),
    )
    .addColumn('category_status', 'text', (col) => col.notNull())
    .addColumn('category_review_reason', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_student_profiles_school_choice',
      sql`(school_id is null) <> (school_name_other is null)`,
    )
    .addCheckConstraint('ck_student_profiles_grade', sql`grade between 1 and 12`)
    .addCheckConstraint(
      'ck_student_profiles_gender',
      sql`gender in ('MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY')`,
    )
    .addCheckConstraint(
      'ck_student_profiles_category',
      sql`(category_status = 'ASSIGNED' and category_id is not null and category_review_reason is null)
        or (category_status = 'PENDING_REVIEW' and category_id is null
            and category_review_reason in ('NO_MATCHING_CATEGORY', 'MULTIPLE_MATCHING_CATEGORIES'))`,
    )
    .execute();

  // Admin review queue: students waiting for a category, per organization.
  await db.schema
    .createIndex('ix_student_profiles_organization_category_status')
    .on('student_profiles')
    .columns(['organization_id', 'category_status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_student_profiles_school_id')
    .on('student_profiles')
    .column('school_id')
    .execute();
  await db.schema
    .createIndex('ix_student_profiles_category_id')
    .on('student_profiles')
    .column('category_id')
    .execute();

  await sql`
    create trigger trg_student_profiles_updated_at before update on student_profiles
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('student_profiles').execute();
  await db.schema.dropTable('users').execute();
}
