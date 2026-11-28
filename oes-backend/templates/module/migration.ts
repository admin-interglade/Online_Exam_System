import { type Kysely, sql } from 'kysely';

/** Creates the `__table__` table, following docs/database-conventions.md. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('__table__')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('school_id', 'uuid')
    .addColumn('name', 'varchar(200)', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  // Tenant-scoped list queries filter on these columns and sort by created_at.
  await db.schema
    .createIndex('ix___table___tenant_created_at')
    .on('__table__')
    .columns(['organization_id', 'school_id', 'created_at'])
    .execute();

  await sql`
    create trigger trg___table___updated_at before update on __table__
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('__table__').execute();
}
