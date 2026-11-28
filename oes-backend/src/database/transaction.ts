import type { Kysely, Transaction } from 'kysely';

import type { Database } from './schema.js';

/**
 * Repositories accept a `DbExecutor` so the same method works inside or outside a transaction.
 * Services own transaction boundaries. Repositories never start transactions themselves.
 */
export type DbExecutor = Kysely<Database> | Transaction<Database>;

export type IsolationLevel = 'read committed' | 'repeatable read' | 'serializable';

/**
 * Runs `work` in a transaction that commits on success and rolls back on any thrown error.
 * Keep transactions short and never call external providers inside one.
 */
export async function withTransaction<T>(
  db: Kysely<Database>,
  work: (trx: Transaction<Database>) => Promise<T>,
  options: { isolationLevel?: IsolationLevel } = {},
): Promise<T> {
  const builder = db.transaction();
  const configured = options.isolationLevel
    ? builder.setIsolationLevel(options.isolationLevel)
    : builder;
  return configured.execute(work);
}
