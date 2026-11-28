# Seeds

Seed files populate **reference data** (lookup values a fresh environment needs) and, for
`local`/`development` only, **synthetic demo data**. The foundation ships none.

- File name: `NNN_snake_case_summary.ts`, run in lexical order by `npm run db:seed`.
- Each file exports `environments` (where it may run) and `run(db)`.
- Seeds must be **idempotent** (`insert ... on conflict do nothing`), so re-running is safe.
- Never seed real personal data, credentials or production secrets.
- Staging and production receive reference data only, never demo data.

```ts
import { type Kysely } from 'kysely';
import { type Database } from '../schema.js';
import { type SeedEnvironment } from '../seed-runner.js';

export const environments: readonly SeedEnvironment[] = ['local', 'development'];

export async function run(db: Kysely<Database>): Promise<void> {
  // await db.insertInto('...').values([...]).onConflict((oc) => oc.doNothing()).execute();
}
```
