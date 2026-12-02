import { type Kysely, sql } from 'kysely';

/**
 * Creates `schools` (owned by the schools module). Portal Admins configure schools; the
 * registration form lists the active ones. Management endpoints come with their own ticket.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('schools')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('name', 'varchar(200)', (col) => col.notNull())
    .addColumn('city', 'varchar(100)')
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('ck_schools_name_not_blank', sql`btrim(name) <> ''`)
    .execute();

  // One school name per organization, ignoring case.
  await sql`
    create unique index uq_schools_organization_name on schools (organization_id, lower(name))
  `.execute(db);

  // Registration lists active schools of one organization, ordered by name.
  await db.schema
    .createIndex('ix_schools_organization_active_name')
    .on('schools')
    .columns(['organization_id', 'is_active', 'name'])
    .execute();

  await sql`
    create trigger trg_schools_updated_at before update on schools
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('schools').execute();
}
