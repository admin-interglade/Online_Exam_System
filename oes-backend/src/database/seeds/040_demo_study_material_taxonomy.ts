import type { Kysely } from 'kysely';

import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

import { DEMO_ORGANIZATION_ID } from './010_demo_registration_setup.js';

/**
 * SYNTHETIC demo sections and topics for the study material library, so the Portal Admin form
 * has something to classify materials with locally. Portal Admins add their own through
 * `POST /api/v1/admin/study-materials/sections` and `/topics`.
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

const SECTIONS = [
  { name: 'Numbers', topics: ['Addition', 'Subtraction'] },
  { name: 'Logic', topics: ['Patterns'] },
  { name: 'Mathematical Puzzles', topics: [] },
] as const;

export async function run(db: Kysely<Database>): Promise<void> {
  await db
    .insertInto('study_material_sections')
    .values(
      SECTIONS.map((section, index) => ({
        organization_id: DEMO_ORGANIZATION_ID,
        name: section.name,
        sort_order: index,
        created_by: null,
        updated_by: null,
      })),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();

  const sections = await db
    .selectFrom('study_material_sections')
    .select(['id', 'name'])
    .where('organization_id', '=', DEMO_ORGANIZATION_ID)
    .execute();

  const topics = SECTIONS.flatMap((section) => {
    const row = sections.find((candidate) => candidate.name === section.name);
    return row
      ? section.topics.map((name, index) => ({
          organization_id: DEMO_ORGANIZATION_ID,
          section_id: row.id,
          name,
          sort_order: index,
          created_by: null,
          updated_by: null,
        }))
      : [];
  });
  if (topics.length > 0) {
    await db
      .insertInto('study_material_topics')
      .values(topics)
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
}
