import type { Kysely } from 'kysely';

import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

/**
 * SYNTHETIC demo data for local development of student registration (OES-33): fictional
 * schools and example categories so the form and category assignment can be tried end to end.
 * Real schools and category rules are configured by Portal Admins (separate tickets).
 *
 * Set `AUTH_REGISTRATION_ORGANIZATION_ID` to DEMO_ORGANIZATION_ID in `.env` to use them.
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

export const DEMO_ORGANIZATION_ID = '0193a7c0-0000-7000-8000-000000000001';

const SCHOOLS = [
  { name: 'Demo Public School', city: 'Pune' },
  { name: 'Demo International School', city: 'Mumbai' },
  { name: 'Sample Vidyalaya', city: 'Nagpur' },
];

/**
 * The program's age groups: 8–10, 11–13 and 14–16, open to every grade. Ages are counted on the
 * age cut-off date (System Settings) or the registration day. A student outside every group
 * (aged 4–7 or 17–18) still registers and is flagged for admin review.
 */
const CATEGORIES = [
  {
    code: 'DEMO-JUNIOR',
    name: 'Junior (Ages 8–10)',
    min_age: 8,
    max_age: 10,
    min_grade: 1,
    max_grade: 12,
  },
  {
    code: 'DEMO-MIDDLE',
    name: 'Middle (Ages 11–13)',
    min_age: 11,
    max_age: 13,
    min_grade: 1,
    max_grade: 12,
  },
  {
    code: 'DEMO-SENIOR',
    name: 'Senior (Ages 14–16)',
    min_age: 14,
    max_age: 16,
    min_grade: 1,
    max_grade: 12,
  },
];

export async function run(db: Kysely<Database>): Promise<void> {
  await db
    .insertInto('organizations')
    .values({ id: DEMO_ORGANIZATION_ID, code: 'DEMO', name: 'Demo Organization' })
    .onConflict((oc) => oc.doNothing())
    .execute();

  await db
    .insertInto('schools')
    .values(SCHOOLS.map((school) => ({ ...school, organization_id: DEMO_ORGANIZATION_ID })))
    .onConflict((oc) => oc.doNothing())
    .execute();

  await db
    .insertInto('student_categories')
    .values(CATEGORIES.map((category) => ({ ...category, organization_id: DEMO_ORGANIZATION_ID })))
    // Re-running the seed brings older demo databases to the current age groups.
    .onConflict((oc) =>
      oc.columns(['organization_id', 'code']).doUpdateSet((eb) => ({
        name: eb.ref('excluded.name'),
        min_age: eb.ref('excluded.min_age'),
        max_age: eb.ref('excluded.max_age'),
        min_grade: eb.ref('excluded.min_grade'),
        max_grade: eb.ref('excluded.max_grade'),
      })),
    )
    .execute();
}
