import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { withTransaction } from '../../src/database/transaction.js';
import { testConfig } from '../helpers/test-app.js';

/**
 * Runs against a real, disposable PostgreSQL database. Set TEST_DATABASE_URL to enable
 * (CI provides one). It migrates up and down, so never point it at a shared database.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('database (PostgreSQL)', () => {
  let database: DatabaseHandle;

  beforeAll(async () => {
    const config = testConfig({ DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' });
    database = createDatabase(config, pino({ level: 'silent' }));
    await database.waitUntilReady();
  });

  afterAll(async () => {
    await database.close();
  });

  it('applies and rolls back migrations', async () => {
    const migrator = createMigrator(database.db);
    const up = await migrator.migrateToLatest();
    expect(up.error).toBeUndefined();

    const fn = await sql<{
      exists: boolean;
    }>`select exists (select 1 from pg_proc where proname = 'set_updated_at') as exists`.execute(
      database.db,
    );
    expect(fn.rows[0]?.exists).toBe(true);

    const pending = await migrator.getMigrations();
    expect(pending.every((migration) => migration.executedAt !== undefined)).toBe(true);

    const down = await migrator.migrateDown();
    expect(down.error).toBeUndefined();
    await migrator.migrateToLatest();
  });

  it('enforces the statement timeout', async () => {
    const short = createDatabase(
      testConfig({ DATABASE_URL: url ?? '', DATABASE_STATEMENT_TIMEOUT_MS: '100' }),
      pino({ level: 'silent' }),
    );
    try {
      await expect(sql`select pg_sleep(1)`.execute(short.db)).rejects.toThrow(/statement timeout/);
    } finally {
      await short.close();
    }
  });

  it('rolls back a transaction when the work throws', async () => {
    await expect(
      withTransaction(database.db, async (trx) => {
        await sql`create table if not exists tx_probe_rollback (id int)`.execute(trx);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    const result = await sql<{
      name: string | null;
    }>`select to_regclass('tx_probe_rollback')::text as name`.execute(database.db);
    expect(result.rows[0]?.name).toBeNull();
  });
});
