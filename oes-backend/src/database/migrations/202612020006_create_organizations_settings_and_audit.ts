import { type Kysely, sql } from 'kysely';

/**
 * Platform foundation data model (OES-1).
 *
 * - `organizations`: the top of the hierarchy (1 organization → many schools → users). Until
 *   now `organization_id` columns had no table behind them. Every organization id already in
 *   use is backfilled here, so the new foreign keys never fail on existing data.
 * - Foreign keys from every `organization_id` column to `organizations`.
 * - Audit fields: `created_by` / `updated_by` on administrator-managed tables
 *   (`organizations`, `schools`, `system_settings`).
 * - `system_settings`: centralized, database-backed configuration at GLOBAL, ORGANIZATION or
 *   SCHOOL scope. Environment-wide settings stay in environment variables (src/config).
 * - `audit_events`: durable, append-only audit trail for administrative operations. A trigger
 *   rejects UPDATE and DELETE, whatever role the application connects with.
 */

const ORGANIZATION_TABLES = ['schools', 'student_categories', 'users', 'student_profiles'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- organizations -------------------------------------------------------------------
  await db.schema
    .createTable('organizations')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('code', 'varchar(50)', (col) => col.notNull())
    .addColumn('name', 'varchar(200)', (col) => col.notNull())
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('created_by', 'uuid')
    .addColumn('updated_by', 'uuid')
    .addCheckConstraint('ck_organizations_name_not_blank', sql`btrim(name) <> ''`)
    .addCheckConstraint('ck_organizations_code_format', sql`code ~ '^[A-Z0-9][A-Z0-9_-]{1,49}$'`)
    .execute();
  await sql`create unique index uq_organizations_code on organizations (code)`.execute(db);
  await sql`
    create trigger trg_organizations_updated_at before update on organizations
    for each row execute function set_updated_at()
  `.execute(db);

  // Backfill every organization id already referenced, with a placeholder name an
  // Organization Admin can change later.
  await sql`
    insert into organizations (id, code, name)
    select id, 'ORG-' || upper(left(replace(id::text, '-', ''), 12)), 'Organization ' || left(id::text, 8)
    from (
      select organization_id as id from schools
      union select organization_id from student_categories
      union select organization_id from users
      union select organization_id from student_profiles
    ) referenced
  `.execute(db);

  for (const table of ORGANIZATION_TABLES) {
    await sql`
      alter table ${sql.table(table)}
        add constraint ${sql.raw(`fk_${table}_organization`)}
        foreign key (organization_id) references organizations (id) on delete restrict
    `.execute(db);
  }

  // --- audit fields on admin-managed tables ---------------------------------------------
  await db.schema
    .alterTable('schools')
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .execute();
  await sql`
    alter table organizations
      add constraint fk_organizations_created_by
        foreign key (created_by) references users (id) on delete set null,
      add constraint fk_organizations_updated_by
        foreign key (updated_by) references users (id) on delete set null
  `.execute(db);

  // --- system_settings -----------------------------------------------------------------
  await db.schema
    .createTable('system_settings')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('scope', 'text', (col) => col.notNull())
    .addColumn('organization_id', 'uuid', (col) =>
      col.references('organizations.id').onDelete('cascade'),
    )
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('cascade'))
    .addColumn('key', 'varchar(100)', (col) => col.notNull())
    .addColumn('value', 'jsonb', (col) => col.notNull())
    .addColumn('description', 'varchar(500)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addCheckConstraint(
      'ck_system_settings_scope',
      sql`(scope = 'GLOBAL' and organization_id is null and school_id is null)
        or (scope = 'ORGANIZATION' and organization_id is not null and school_id is null)
        or (scope = 'SCHOOL' and organization_id is not null and school_id is not null)`,
    )
    .addCheckConstraint(
      'ck_system_settings_key_format',
      sql`key ~ '^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)+$'`,
    )
    .execute();
  // One value per key and scope target. NULLs are distinct in plain unique indexes, so each
  // scope gets its own partial index.
  await sql`create unique index uq_system_settings_global on system_settings (key) where scope = 'GLOBAL'`.execute(
    db,
  );
  await sql`
    create unique index uq_system_settings_organization on system_settings (organization_id, key)
    where scope = 'ORGANIZATION'
  `.execute(db);
  await sql`
    create unique index uq_system_settings_school on system_settings (school_id, key)
    where scope = 'SCHOOL'
  `.execute(db);
  await sql`
    create trigger trg_system_settings_updated_at before update on system_settings
    for each row execute function set_updated_at()
  `.execute(db);

  // --- audit_events (append-only) --------------------------------------------------------
  await db.schema
    .createTable('audit_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull())
    .addColumn('action', 'varchar(150)', (col) => col.notNull())
    .addColumn('outcome', 'text', (col) => col.notNull())
    .addColumn('actor_type', 'text', (col) => col.notNull())
    .addColumn('actor_id', 'varchar(64)')
    .addColumn('session_id', 'varchar(64)')
    .addColumn('ip', 'varchar(64)')
    .addColumn('user_agent', 'varchar(512)')
    // No foreign keys: audit rows must outlive the rows they describe.
    .addColumn('organization_id', 'uuid')
    .addColumn('school_id', 'uuid')
    .addColumn('resource_type', 'varchar(100)', (col) => col.notNull())
    .addColumn('resource_id', 'varchar(100)')
    .addColumn('correlation_id', 'varchar(128)')
    .addColumn('metadata', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('hash', 'char(64)', (col) => col.notNull())
    .addColumn('previous_hash', 'char(64)')
    .addColumn('recorded_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_audit_events_outcome', sql`outcome in ('success', 'failure', 'denied')`)
    .addCheckConstraint(
      'ck_audit_events_actor_type',
      sql`actor_type in ('user', 'system', 'integration', 'anonymous')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_audit_events_organization_occurred_at')
    .on('audit_events')
    .columns(['organization_id', 'occurred_at'])
    .execute();
  await db.schema
    .createIndex('ix_audit_events_actor_occurred_at')
    .on('audit_events')
    .columns(['actor_id', 'occurred_at'])
    .execute();
  await db.schema
    .createIndex('ix_audit_events_resource')
    .on('audit_events')
    .columns(['resource_type', 'resource_id'])
    .execute();
  await sql`
    create or replace function reject_audit_event_change() returns trigger
    language plpgsql as $$
    begin
      raise exception 'audit_events is append-only' using errcode = 'insufficient_privilege';
    end;
    $$
  `.execute(db);
  await sql`
    create trigger trg_audit_events_append_only before update or delete on audit_events
    for each row execute function reject_audit_event_change()
  `.execute(db);
  await sql`
    create trigger trg_audit_events_no_truncate before truncate on audit_events
    for each statement execute function reject_audit_event_change()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('audit_events').execute();
  await sql`drop function if exists reject_audit_event_change()`.execute(db);
  await db.schema.dropTable('system_settings').execute();

  await db.schema.alterTable('schools').dropColumn('created_by').dropColumn('updated_by').execute();
  for (const table of ORGANIZATION_TABLES) {
    await sql`
      alter table ${sql.table(table)} drop constraint ${sql.raw(`fk_${table}_organization`)}
    `.execute(db);
  }
  await db.schema.dropTable('organizations').execute();
}
