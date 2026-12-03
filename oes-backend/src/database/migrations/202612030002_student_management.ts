import { type Kysely, sql } from 'kysely';

/**
 * Central student management (ADR 0010), owned by the `student-management` module.
 *
 * - `student_profiles` gains deactivation fields (who, when, why, and the status to restore) and
 *   `merged_into_user_id` for accounts merged into another one.
 * - `student_profile_changes`: old and new values of every administrative profile change (admin
 *   edit, approved change request), with the category before and after, actor and reason.
 * - `profile_change_requests`: corrections students ask for; at most one PENDING per student.
 * - `student_merges`: one row per merge (a source can be merged once), with what was moved.
 * - Search indexes: trigram indexes on name and email when the `pg_trgm` extension can be used,
 *   plus plain indexes for the filters.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table student_profiles
      add column deactivated_at timestamptz,
      add column deactivated_by uuid references users (id) on delete set null,
      add column deactivation_reason varchar(500),
      add column status_before_deactivation text,
      add column merged_into_user_id uuid references student_profiles (user_id) on delete restrict,
      add column merged_at timestamptz,
      add constraint ck_student_profiles_status_before_deactivation check (
        status_before_deactivation is null
        or status_before_deactivation in ('PENDING_PAYMENT', 'ACTIVE')),
      add constraint ck_student_profiles_not_merged_into_self check (merged_into_user_id <> user_id)
  `.execute(db);

  await db.schema
    .createTable('student_profile_changes')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('cascade'),
    )
    .addColumn('source', 'varchar(20)', (col) => col.notNull())
    .addColumn('change_request_id', 'uuid')
    .addColumn('changes', 'jsonb', (col) => col.notNull())
    .addColumn('category_before', 'jsonb')
    .addColumn('category_after', 'jsonb')
    .addColumn('reason', 'varchar(500)', (col) => col.notNull())
    .addColumn('changed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_student_profile_changes_source',
      sql`source in ('ADMIN_EDIT', 'CHANGE_REQUEST')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_student_profile_changes_student')
    .on('student_profile_changes')
    .columns(['student_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('profile_change_requests')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('cascade'),
    )
    .addColumn('requested_changes', 'jsonb', (col) => col.notNull())
    .addColumn('student_note', 'varchar(1000)')
    .addColumn('status', 'varchar(20)', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('decided_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('decided_at', 'timestamptz')
    .addColumn('decision_reason', 'varchar(500)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_profile_change_requests_status',
      sql`status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')`,
    )
    .addCheckConstraint(
      'ck_profile_change_requests_decision',
      sql`(status = 'PENDING') = (decided_at is null)`,
    )
    .execute();
  await sql`
    create unique index uq_profile_change_requests_one_pending
      on profile_change_requests (student_id) where status = 'PENDING'
  `.execute(db);
  await db.schema
    .createIndex('ix_profile_change_requests_queue')
    .on('profile_change_requests')
    .columns(['organization_id', 'status', 'created_at'])
    .execute();
  await sql`
    create trigger trg_profile_change_requests_updated_at before update on profile_change_requests
    for each row execute function set_updated_at()
  `.execute(db);

  await db.schema
    .createTable('student_merges')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('source_student_id', 'uuid', (col) =>
      col.notNull().unique().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('target_student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('reason', 'varchar(500)', (col) => col.notNull())
    .addColumn('identity_verification', 'varchar(500)', (col) => col.notNull())
    .addColumn('moved', 'jsonb', (col) => col.notNull())
    .addColumn('merged_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_student_merges_distinct', sql`source_student_id <> target_student_id`)
    .execute();

  // Search filters (all within one organization).
  await db.schema
    .createIndex('ix_student_profiles_organization_category')
    .on('student_profiles')
    .columns(['organization_id', 'category_id'])
    .execute();
  await db.schema
    .createIndex('ix_student_profiles_organization_school_grade')
    .on('student_profiles')
    .columns(['organization_id', 'school_id', 'grade'])
    .execute();
  // Substring search on name and email. pg_trgm may need extra privileges; without it the
  // search still works, only slower on very large tables.
  await sql`
    do $$
    begin
      create extension if not exists pg_trgm;
      create index if not exists ix_student_profiles_full_name_trgm
        on student_profiles using gin (lower(full_name) gin_trgm_ops);
      create index if not exists ix_users_email_trgm on users using gin (email gin_trgm_ops);
    exception when insufficient_privilege or feature_not_supported or undefined_file then
      raise notice 'pg_trgm unavailable; student search indexes skipped';
    end
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_users_email_trgm`.execute(db);
  await sql`drop index if exists ix_student_profiles_full_name_trgm`.execute(db);
  await db.schema.dropIndex('ix_student_profiles_organization_school_grade').execute();
  await db.schema.dropIndex('ix_student_profiles_organization_category').execute();
  await db.schema.dropTable('student_merges').execute();
  await db.schema.dropTable('profile_change_requests').execute();
  await db.schema.dropTable('student_profile_changes').execute();
  await sql`
    alter table student_profiles
      drop column merged_at,
      drop column merged_into_user_id,
      drop column status_before_deactivation,
      drop column deactivation_reason,
      drop column deactivated_by,
      drop column deactivated_at
  `.execute(db);
}
