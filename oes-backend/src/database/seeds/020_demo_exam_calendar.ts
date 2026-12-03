import type { Kysely } from 'kysely';

import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

import { DEMO_ORGANIZATION_ID } from './010_demo_registration_setup.js';

/**
 * SYNTHETIC demo data for the public website (OES-29, OES-31): the three exam levels, a few
 * published exams around today's date, and a registration fee, so the landing page, calendar and
 * eligibility checker can be tried locally. Real exams are created by Portal Admins.
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);

const LEVELS = [
  {
    code: 'LEVEL_1',
    name: 'Level 1',
    sequence: 1,
    description: 'Online, 7 sections × 5 questions',
  },
  {
    code: 'LEVEL_2',
    name: 'Level 2',
    sequence: 2,
    description: 'Online, advanced; open only to Level 1 qualifiers',
  },
  {
    code: 'LEVEL_3',
    name: 'Level 3',
    sequence: 3,
    description: 'In person; open only to Level 2 qualifiers',
  },
];

export async function run(db: Kysely<Database>): Promise<void> {
  await db
    .insertInto('exam_levels')
    .values(
      LEVELS.map((level) => ({
        ...level,
        organization_id: DEMO_ORGANIZATION_ID,
        created_by: null,
        updated_by: null,
      })),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();

  const levels = await db
    .selectFrom('exam_levels')
    .select(['id', 'code'])
    .where('organization_id', '=', DEMO_ORGANIZATION_ID)
    .execute();
  const categories = await db
    .selectFrom('student_categories')
    .select(['id', 'code'])
    .where('organization_id', '=', DEMO_ORGANIZATION_ID)
    .execute();
  const level = (code: string) => levels.find((row) => row.code === code)?.id;
  const category = (code: string) => categories.find((row) => row.code === code)?.id;

  const exams = [
    {
      code: 'DEMO-L1-JR',
      title: 'Level 1: Junior',
      level: 'LEVEL_1',
      cat: 'DEMO-JUNIOR',
      opens: -3,
      closes: 12,
      starts: 20,
    },
    {
      code: 'DEMO-L1-MID',
      title: 'Level 1: Middle',
      level: 'LEVEL_1',
      cat: 'DEMO-MIDDLE',
      opens: 4,
      closes: 18,
      starts: 25,
    },
    {
      code: 'DEMO-L2-SR',
      title: 'Level 2: Senior',
      level: 'LEVEL_2',
      cat: 'DEMO-SENIOR',
      opens: -20,
      closes: -2,
      starts: 6,
    },
  ];
  for (const exam of exams) {
    const levelId = level(exam.level);
    const categoryId = category(exam.cat);
    if (!levelId || !categoryId) continue;
    await db
      .insertInto('exams')
      .values({
        organization_id: DEMO_ORGANIZATION_ID,
        category_id: categoryId,
        exam_level_id: levelId,
        code: exam.code,
        title: exam.title,
        description: null,
        status: 'PUBLISHED',
        registration_opens_at: at(exam.opens),
        registration_closes_at: at(exam.closes),
        starts_at: at(exam.starts),
        ends_at: at(exam.starts + 1),
        duration_minutes: 60,
        total_marks: 35,
        pass_marks: 14,
        snapshot_interval_seconds: null,
        published_at: new Date(),
        published_by: null,
        created_by: null,
        updated_by: null,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }

  await db
    .insertInto('system_settings')
    .values({
      scope: 'ORGANIZATION',
      organization_id: DEMO_ORGANIZATION_ID,
      school_id: null,
      key: 'payments.registration-fee',
      value: JSON.stringify({ amount: 499, currency: 'INR' }),
      description: 'Demo registration fee',
      created_by: null,
      updated_by: null,
    })
    .onConflict((oc) => oc.doNothing())
    .execute();
}
