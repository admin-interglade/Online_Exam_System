import type { Kysely } from 'kysely';

import type { Database } from '../../src/database/schema.js';

/**
 * Creates the organization a suite works in. Every `organization_id` references
 * `organizations` (migration 202612020006), so suites insert theirs before any school or user.
 */
export async function createTestOrganization(db: Kysely<Database>, id: string): Promise<void> {
  const code = `T-${id.replace(/-/g, '').slice(0, 16).toUpperCase()}`;
  await db
    .insertInto('organizations')
    .values({ id, code, name: `Test organization ${id.slice(0, 8)}` })
    .onConflict((oc) => oc.doNothing())
    .execute();
}
