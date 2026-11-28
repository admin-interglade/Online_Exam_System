import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { MigrationResultSet } from 'kysely/migration';

import { loadConfig } from '../../config/index.js';
import { createLogger } from '../../observability/logger.js';
import { createDatabase } from '../client.js';
import { createMigrator, MIGRATIONS_DIR } from '../migrator.js';

/**
 * Usage: migrate <latest|up|down|status|create <summary>>
 * Deployments run `latest` as a separate step before new instances start.
 */
const TEMPLATE = `import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // await db.schema.createTable('...').execute();
  await sql\`select 1\`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql\`select 1\`.execute(db);
}
`;

function timestamp(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
}

async function main(): Promise<void> {
  const [command = 'status', name] = process.argv.slice(2);

  if (command === 'create') {
    if (!name || !/^[a-z0-9_]+$/.test(name)) throw new Error('Usage: create <snake_case_summary>');
    const file = path.join(MIGRATIONS_DIR, `${timestamp()}_${name}.ts`);
    await writeFile(file, TEMPLATE, { flag: 'wx' });
    process.stdout.write(`Created ${path.relative(process.cwd(), file)}\n`);
    return;
  }

  const config = loadConfig();
  const logger = createLogger(config);
  const database = createDatabase(config, logger);
  const migrator = createMigrator(database.db);

  try {
    if (command === 'status') {
      for (const migration of await migrator.getMigrations()) {
        const state = migration.executedAt
          ? `applied ${migration.executedAt.toISOString()}`
          : 'pending';
        process.stdout.write(`${migration.name}  ${state}\n`);
      }
      return;
    }

    let result: MigrationResultSet;
    if (command === 'latest') result = await migrator.migrateToLatest();
    else if (command === 'up') result = await migrator.migrateUp();
    else if (command === 'down') {
      if (config.isDeployed)
        throw new Error('Refusing "down" in staging/production; write a forward migration');
      result = await migrator.migrateDown();
    } else throw new Error(`Unknown command "${command}"`);

    for (const item of result.results ?? []) {
      logger.info(
        { migration: item.migrationName, direction: item.direction, status: item.status },
        'migration',
      );
    }
    if (result.error) {
      throw result.error instanceof Error
        ? result.error
        : new Error('Migration failed', { cause: result.error });
    }
    if (!result.results?.length) logger.info('no migrations to run');
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
