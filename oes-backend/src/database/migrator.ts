import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Kysely } from 'kysely';
import { FileMigrationProvider, Migrator } from 'kysely/migration';

import type { Database } from './schema.js';

/**
 * Migrations live in `src/database/migrations` (compiled to `dist/database/migrations`).
 * File names are `YYYYMMDDHHMM_snake_case_summary.ts` and run in lexical order. Create one
 * with `npm run db:migration:create -- <summary>`.
 */
export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
export const MIGRATION_TABLE = 'schema_migrations';
export const MIGRATION_LOCK_TABLE = 'schema_migrations_lock';

export function createMigrator(db: Kysely<Database>, migrationFolder = MIGRATIONS_DIR): Migrator {
  return new Migrator({
    db,
    migrationTableName: MIGRATION_TABLE,
    migrationLockTableName: MIGRATION_LOCK_TABLE,
    // Branches merge in any order, so a migration can sort before one that is already applied
    // (e.g. 202612070001_student_category… after 202612070002_messaging). Run it instead of
    // refusing with "corrupted migrations". Each migration must still be independent of the
    // ones that sort after it.
    allowUnorderedMigrations: true,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder,
      import: (filePath: string) => import(pathToFileURL(filePath).href) as Promise<unknown>,
    }),
  });
}
