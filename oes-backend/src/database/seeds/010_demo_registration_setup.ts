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

/** Example rules only. Grades 11–12 are deliberately left out so "pending review" can be tried. */
const CATEGORIES = [
  {
    code: 'DEMO-JUNIOR',
    name: 'Junior (Grades 1–4)',
    min_age: 5,
    max_age: 11,
    min_grade: 1,
    max_grade: 4,
  },
  {
    code: 'DEMO-MIDDLE',
    name: 'Middle (Grades 5–7)',
    min_age: 9,
    max_age: 14,
    min_grade: 5,
    max_grade: 7,
  },
  {
    code: 'DEMO-SENIOR',
    name: 'Senior (Grades 8–10)',
    min_age: 12,
    max_age: 17,
    min_grade: 8,
    max_grade: 10,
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
    .onConflict((oc) => oc.columns(['organization_id', 'code']).doNothing())
    .execute();
}
