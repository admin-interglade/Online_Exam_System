import { type CreateTableBuilder, type Kysely, sql } from 'kysely';

/**
 * Column bundles shared by migrations. Lives outside `migrations/` because the migrator loads
 * every file in that folder. Migrations that already ran depend on these helpers, so never
 * change what an existing helper produces: add a new helper instead.
 */

/** `created_at` / `updated_at`, maintained by the database (see `withUpdatedAtTrigger`). */
export function timestamps<T extends string, C extends string>(table: CreateTableBuilder<T, C>) {
  return table
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`));
}

/**
 * Audit fields for administrator-managed rows: who created and who last changed the row.
 * `on delete set null` keeps the row when the admin account is removed; the full history is
 * in `audit_events`.
 */
export function auditColumns<T extends string, C extends string>(table: CreateTableBuilder<T, C>) {
  return timestamps(table)
    .addColumn('created_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('updated_by', 'uuid', (col) => col.references('users.id').onDelete('set null'));
}

/** Attaches the `set_updated_at()` trigger (migration 202611280001). */
export async function withUpdatedAtTrigger(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`
    create trigger ${sql.raw(`trg_${table}_updated_at`)} before update on ${sql.table(table)}
    for each row execute function set_updated_at()
  `.execute(db);
}

/** Every listed table's `organization_id` must reference `organizations`. */
export function organizationColumn<T extends string, C extends string>(
  table: CreateTableBuilder<T, C>,
) {
  return table.addColumn('organization_id', 'uuid', (col) =>
    col.notNull().references('organizations.id').onDelete('restrict'),
  );
}
