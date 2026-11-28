import { type Kysely, sql } from 'kysely';

/**
 * Foundation helpers only, no business tables.
 *
 * `set_updated_at()` is the trigger function every table with an `updated_at` column attaches,
 * so the timestamp is maintained by the database even for writes outside the app:
 *
 *   create trigger trg_<table>_updated_at before update on <table>
 *     for each row execute function set_updated_at();
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function set_updated_at() returns trigger
    language plpgsql as $$
    begin
      new.updated_at = now();
      return new;
    end;
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists set_updated_at()`.execute(db);
}
