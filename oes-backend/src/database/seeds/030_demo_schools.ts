import type { Kysely } from 'kysely';

import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

/**
 * SYNTHETIC demo schools for trying the Portal Admin school screens: list, search, filters
 * (board, state, status), sorting, paging and export. Fictional names, `example.com` addresses
 * and made-up phone numbers only.
 *
 * Built for filtering and search:
 * - boards and states differ, so every filter has something to show;
 * - two schools are DEACTIVATED, for the status filter;
 * - grade sets differ;
 * - names share words ("Green Valley", "Sunrise", "Public") so search matches several rows.
 *
 * Added to the organization the demo Portal Admin belongs to (the same one as seed 010).
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

export const DEMO_SCHOOLS_ORGANIZATION_ID = '0193a7c0-0000-7000-8000-000000000001';

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

const SCHOOLS = [
  {
    code: 'TEST-SCH-01',
    name: 'Green Valley Public School',
    board: 'CBSE',
    city: 'Pune',
    state: 'Maharashtra',
    grades: range(1, 12),
    active: true,
  },
  {
    code: 'TEST-SCH-02',
    name: 'Green Valley International School',
    board: 'IB',
    city: 'Mumbai',
    state: 'Maharashtra',
    grades: range(6, 12),
    active: true,
  },
  {
    code: 'TEST-SCH-03',
    name: 'Sunrise Public School',
    board: 'CISCE',
    city: 'Bengaluru',
    state: 'Karnataka',
    grades: range(1, 10),
    active: true,
  },
  {
    code: 'TEST-SCH-04',
    name: 'Sunrise Academy',
    board: 'CBSE',
    city: 'Delhi',
    state: 'Delhi',
    grades: range(5, 12),
    active: false,
  },
  {
    code: 'TEST-SCH-05',
    name: 'Lotus Model School',
    board: 'STATE_BOARD',
    city: 'Chennai',
    state: 'Tamil Nadu',
    grades: range(1, 8),
    active: true,
  },
  {
    code: 'TEST-SCH-06',
    name: 'Himalaya Public School',
    board: 'NIOS',
    city: 'Dehradun',
    state: 'Uttarakhand',
    grades: [9, 10, 11, 12],
    active: true,
  },
  {
    code: 'TEST-SCH-07',
    name: 'Riverside Cambridge School',
    board: 'CAMBRIDGE',
    city: 'Hyderabad',
    state: 'Telangana',
    grades: range(3, 10),
    active: true,
  },
  {
    code: 'TEST-SCH-08',
    name: 'St. Xavier Junior School',
    board: 'STATE_BOARD',
    city: 'Kolkata',
    state: 'West Bengal',
    grades: range(1, 5),
    active: false,
  },
  {
    code: 'TEST-SCH-09',
    name: 'Little Stars Learning Centre',
    board: 'OTHER',
    city: 'Jaipur',
    state: 'Rajasthan',
    grades: range(1, 4),
    active: true,
  },
  {
    code: 'TEST-SCH-10',
    name: 'Oakwood Public School',
    board: 'CISCE',
    city: 'Ahmedabad',
    state: 'Gujarat',
    grades: [6, 7, 8, 9, 10],
    active: true,
  },
] as const;

export async function run(db: Kysely<Database>): Promise<void> {
  await db
    .insertInto('schools')
    .values(
      SCHOOLS.map((school, index) => ({
        organization_id: DEMO_SCHOOLS_ORGANIZATION_ID,
        code: school.code,
        name: school.name,
        board: school.board,
        address: `${String(10 + index)} Demo Road, ${school.city}`,
        city: school.city,
        state: school.state,
        contact_person: `Principal ${school.city}`,
        email: `office${String(index + 1).padStart(2, '0')}@demo-schools.example.com`,
        phone: `+9198000000${String(index + 1).padStart(2, '0')}`,
        grades: [...school.grades],
        is_active: school.active,
      })),
    )
    // Re-running is safe: a school whose code or name already exists is left as it is.
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}
