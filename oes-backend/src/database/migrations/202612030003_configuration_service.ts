import { type Kysely, sql } from 'kysely';

/**
 * Configuration service (ADR 0011), owned by the system-settings module.
 *
 * - `setting_changes`: the configuration change history. One row per setting per change set,
 *   with previous and new value, administrator, time and outcome (SUCCESS, or FAILURE for a
 *   rejected attempt with the reason). Append-only: a trigger rejects UPDATE and DELETE.
 * - Permissions `configuration:read` and `configuration:manage` for Portal and Organization
 *   Admins (the permission matrix in modules/auth/permission-matrix.ts has the same grants).
 */
const PERMISSIONS = [
  ['configuration:read', 'View system configuration and its change history'],
  ['configuration:manage', 'Change system configuration'],
] as const;

const GRANTS = [
  ['ORGANIZATION_ADMIN', 'configuration:read'],
  ['ORGANIZATION_ADMIN', 'configuration:manage'],
  ['PORTAL_ADMIN', 'configuration:read'],
  ['PORTAL_ADMIN', 'configuration:manage'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('setting_changes')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('cascade'),
    )
    .addColumn('change_set_id', 'uuid', (col) => col.notNull())
    .addColumn('setting_key', 'varchar(100)', (col) => col.notNull())
    .addColumn('previous_value', 'jsonb')
    .addColumn('new_value', 'jsonb')
    .addColumn('outcome', 'varchar(10)', (col) => col.notNull())
    .addColumn('failure_reason', 'varchar(500)')
    .addColumn('changed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('changed_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_setting_changes_outcome', sql`outcome in ('SUCCESS', 'FAILURE')`)
    .execute();
  await db.schema
    .createIndex('ix_setting_changes_organization_changed_at')
    .on('setting_changes')
    .columns(['organization_id', 'changed_at'])
    .execute();
  await db.schema
    .createIndex('ix_setting_changes_organization_key')
    .on('setting_changes')
    .columns(['organization_id', 'setting_key', 'changed_at'])
    .execute();
  await sql`
    create function reject_setting_change_modification() returns trigger language plpgsql as $$
    begin
      raise exception 'setting_changes is append-only';
    end
    $$
  `.execute(db);
  await sql`
    create trigger trg_setting_changes_append_only before update or delete on setting_changes
    for each row execute function reject_setting_change_modification()
  `.execute(db);

  const rows = (pairs: readonly (readonly [string, string])[]) =>
    sql.join(pairs.map(([first, second]) => sql`(${first}, ${second})`));
  await sql`insert into permissions (code, description) values ${rows(PERMISSIONS)}`.execute(db);
  await sql`insert into role_permissions (role_code, permission_code) values ${rows(GRANTS)}`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await db.schema.dropTable('setting_changes').execute();
  await sql`drop function reject_setting_change_modification()`.execute(db);
}
