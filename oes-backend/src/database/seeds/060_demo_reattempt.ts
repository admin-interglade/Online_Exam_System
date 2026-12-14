import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';

import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

import { DEMO_ORGANIZATION_ID } from './010_demo_registration_setup.js';

/**
 * SYNTHETIC demo data for the Level 1 re-attempt: it builds on the improvement-plan demo student
 * (`improvement.demo@demo-students.example.com`, seed 050), who has a published NOT_QUALIFIED
 * Level 1 result. It adds a second, upcoming and published Level 1 exam cycle that is open for
 * registration, with a fixed paper of new questions (none of them seen in the first exam), so
 * the student can check eligibility, register and start the exam.
 *
 * - Idempotent. Needs the improvement-plan demo seed (050).
 * - The default organization rule (3 attempts, 30 days cooling) applies; the new cycle starts
 *   after the cooling period ends. Delete the cycle by its code `DEMO-L1-CYCLE-2`.
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

const EMAIL = 'improvement.demo@demo-students.example.com';
const CATEGORY_CODE = 'DEMO-JUNIOR';
const EXAM_CODE = 'DEMO-L1-CYCLE-2';
const QUESTION_PREFIX = 'Demo reattempt question';
const QUESTION_COUNT = 10;
const DAY = 86_400_000;

export async function run(db: Kysely<Database>): Promise<void> {
  const organizationId = DEMO_ORGANIZATION_ID;
  const student = await db
    .selectFrom('users')
    .select('id')
    .where('email', '=', EMAIL)
    .executeTakeFirst();
  if (!student) throw new Error('Run the improvement-plan demo seed (050) first.');
  const category = await db
    .selectFrom('student_categories')
    .select('id')
    .where('organization_id', '=', organizationId)
    .where('code', '=', CATEGORY_CODE)
    .executeTakeFirst();
  const level = await db
    .selectFrom('exam_levels')
    .select('id')
    .where('organization_id', '=', organizationId)
    .where('sequence', '=', 1)
    .executeTakeFirst();
  if (!category || !level) {
    throw new Error('Run the demo registration (010) and exam calendar (020) seeds first.');
  }

  await db
    .insertInto('exams')
    .values({
      organization_id: organizationId,
      category_id: category.id,
      exam_level_id: level.id,
      code: EXAM_CODE,
      title: 'Level 1: Junior (demo second cycle)',
      description: null,
      status: 'PUBLISHED',
      registration_opens_at: new Date(Date.now() - DAY),
      registration_closes_at: new Date(Date.now() + 40 * DAY),
      starts_at: new Date(Date.now() + 45 * DAY),
      ends_at: new Date(Date.now() + 46 * DAY),
      duration_minutes: 60,
      total_marks: QUESTION_COUNT,
      pass_marks: 4,
      snapshot_interval_seconds: null,
      published_at: new Date(),
      published_by: null,
      created_by: null,
      updated_by: null,
    })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const exam = await db
    .selectFrom('exams')
    .select('id')
    .where('organization_id', '=', organizationId)
    .where('code', '=', EXAM_CODE)
    .executeTakeFirstOrThrow();

  const attached = await db
    .selectFrom('exam_questions')
    .select('question_id')
    .where('exam_id', '=', exam.id)
    .limit(1)
    .executeTakeFirst();
  if (attached) return;

  const questionIds: string[] = [];
  for (let index = 1; index <= QUESTION_COUNT; index += 1) {
    const stem = `${QUESTION_PREFIX} ${String(index)}`;
    const found = await db
      .selectFrom('questions')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('stem', '=', stem)
      .executeTakeFirst();
    if (found) {
      questionIds.push(found.id);
      continue;
    }
    const created = await db
      .insertInto('questions')
      .values({
        id: randomUUID(),
        organization_id: organizationId,
        category_id: category.id,
        exam_level_id: level.id,
        type: 'NUMERIC',
        stem,
        difficulty: 'MEDIUM',
        topic: index % 2 === 0 ? 'Addition' : 'Subtraction',
        default_marks: 1,
        answer_key: JSON.stringify({ value: 42, tolerance: 0 }),
        review_status: 'APPROVED',
        is_active: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    questionIds.push(created.id);
  }
  await db
    .insertInto('exam_questions')
    .values(
      questionIds.map((questionId, index) => ({
        exam_id: exam.id,
        question_id: questionId,
        position: index + 1,
        section: null,
        marks: 1,
        negative_marks: 0,
      })),
    )
    .execute();
}
