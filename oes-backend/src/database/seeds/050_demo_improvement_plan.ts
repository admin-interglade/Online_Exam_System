import { randomUUID } from 'node:crypto';

import { type Kysely, sql } from 'kysely';

import { ScryptPasswordHasher } from '../../common/security/password.js';
import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

import { DEMO_ORGANIZATION_ID } from './010_demo_registration_setup.js';

/**
 * SYNTHETIC demo data for the personalised improvement plan: one Level 1 student whose published
 * result is NOT_QUALIFIED (Numbers 25 %: Addition 0 of 2, Subtraction 1 of 2; Logic 100 %), a few
 * topic-tagged study materials and a pool of topic-tagged practice questions.
 *
 * - Sign in as `improvement.demo@demo-students.example.com` with the shared demo password
 *   `Student@123`. Delete it later by that email domain.
 * - The plan itself is created by the application (the results hook, the background sweep every
 *   5 minutes, or the first time the student opens the page), not by this seed.
 * - Needs the demo registration setup (010), the exam calendar (020) and the study material
 *   taxonomy (040: Numbers > Addition, Subtraction; Logic > Patterns). Idempotent.
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

const EMAIL = 'improvement.demo@demo-students.example.com';
const PASSWORD = 'Student@123';
const CATEGORY_CODE = 'DEMO-JUNIOR';
const EXAM_CODE = 'DEMO-L1-RESULT';
const QUESTION_PREFIX = 'Demo plan question';
const DAY = 86_400_000;

const MATERIALS = [
  { title: 'Addition: the basics', topic: 'Addition', difficulty: 'EASY' },
  { title: 'Addition: carrying over', topic: 'Addition', difficulty: 'MEDIUM' },
  { title: 'Subtraction: the basics', topic: 'Subtraction', difficulty: 'EASY' },
  { title: 'Spotting patterns', topic: 'Patterns', difficulty: 'EASY' },
] as const;

/** The questions of the result (in this order), then extra practice questions per topic. */
const RESULT_QUESTIONS = [
  { topic: 'Addition', section: 1, correct: false },
  { topic: 'Addition', section: 1, correct: false },
  { topic: 'Subtraction', section: 1, correct: true },
  { topic: 'Subtraction', section: 1, correct: false },
  { topic: 'Patterns', section: 2, correct: true },
  { topic: 'Patterns', section: 2, correct: true },
] as const;
const EXTRA_PER_TOPIC = [
  { topic: 'Addition', difficulty: 'EASY' },
  { topic: 'Addition', difficulty: 'MEDIUM' },
  { topic: 'Subtraction', difficulty: 'EASY' },
] as const;
const EXTRA_COUNT = 6;

export async function run(db: Kysely<Database>): Promise<void> {
  const organizationId = DEMO_ORGANIZATION_ID;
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
  const topics = await db
    .selectFrom('study_material_topics as t')
    .innerJoin('study_material_sections as s', 's.id', 't.section_id')
    .select(['t.id as topic_id', 't.name as topic_name', 's.id as section_id'])
    .where('s.organization_id', '=', organizationId)
    .execute();
  if (topics.length === 0) {
    throw new Error('Run the study material taxonomy seed (040) first.');
  }

  // --- study materials (articles: no file needed) -------------------------------------------------
  for (const [index, item] of MATERIALS.entries()) {
    const topic = topics.find((row) => row.topic_name === item.topic);
    if (!topic) continue;
    const exists = await db
      .selectFrom('study_materials')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('title', '=', item.title)
      .executeTakeFirst();
    if (exists) continue;
    await db
      .insertInto('study_materials')
      .values({
        organization_id: organizationId,
        school_id: null,
        category_id: null,
        exam_level_id: null,
        exam_id: null,
        title: item.title,
        description: `A short lesson on ${item.topic.toLowerCase()}.`,
        material_type: 'ARTICLE',
        storage_key: null,
        external_url: null,
        content_type: null,
        size_bytes: null,
        is_published: true,
        published_at: new Date(Date.now() - (index + 1) * DAY),
        status: 'PUBLISHED',
        difficulty: item.difficulty,
        section_id: topic.section_id,
        topic_id: topic.topic_id,
        content: `This is demo content about ${item.topic.toLowerCase()}. Work through the examples, then try the practice test.`,
        file_name: null,
        checksum_sha256: null,
        video_provider: null,
        video_reference: null,
        published_by: null,
        archived_at: null,
        created_by: null,
        updated_by: null,
      })
      .execute();
  }

  // --- practice questions (numeric answers: no options needed) ----------------------------------------
  const questionIds: string[] = [];
  const addQuestion = async (stem: string, topic: string, difficulty: 'EASY' | 'MEDIUM') => {
    const found = await db
      .selectFrom('questions')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('stem', '=', stem)
      .executeTakeFirst();
    if (found) return found.id;
    const created = await db
      .insertInto('questions')
      .values({
        id: randomUUID(),
        organization_id: organizationId,
        category_id: category.id,
        exam_level_id: null,
        type: 'NUMERIC',
        stem,
        difficulty,
        topic,
        default_marks: 1,
        answer_key: JSON.stringify({ value: 42, tolerance: 0 }),
        review_status: 'APPROVED',
        is_active: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return created.id;
  };
  for (const [index, item] of RESULT_QUESTIONS.entries()) {
    questionIds.push(
      await addQuestion(
        `${QUESTION_PREFIX} R${String(index + 1)}: ${item.topic}`,
        item.topic,
        'MEDIUM',
      ),
    );
  }
  for (const item of EXTRA_PER_TOPIC) {
    for (let index = 1; index <= EXTRA_COUNT; index += 1) {
      await addQuestion(
        `${QUESTION_PREFIX} ${item.topic} ${item.difficulty} ${String(index)}`,
        item.topic,
        item.difficulty,
      );
    }
  }

  // --- the student ------------------------------------------------------------------------------------
  const passwordHash = await new ScryptPasswordHasher().hash(PASSWORD);
  const existing = await db
    .selectFrom('users')
    .select('id')
    .where('email', '=', EMAIL)
    .executeTakeFirst();
  let studentId = existing?.id;
  if (!studentId) {
    const user = await db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: EMAIL,
        mobile: '+919100009901',
        password_hash: passwordHash,
        status: 'ACTIVE',
        email_verified: true,
        mobile_verified: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    studentId = user.id;
    await db
      .insertInto('user_roles')
      .values({ user_id: studentId, role_code: 'STUDENT' })
      .execute();
    await db
      .insertInto('student_profiles')
      .values({
        user_id: studentId,
        organization_id: organizationId,
        school_id: null,
        school_name_other: 'Demo Private Tutorial Pune',
        full_name: 'Improvement Demo',
        date_of_birth: '2016-03-01',
        age_at_registration: 10,
        grade: 5,
        gender: 'FEMALE',
        parent_guardian_name: 'Demo Guardian',
        address: '1 Demo Street, Pune',
        category_id: category.id,
        category_status: 'ASSIGNED',
        category_review_reason: null,
      })
      .execute();
  }

  // --- a closed Level 1 exam with a published, NOT_QUALIFIED result ---------------------------------
  await db
    .insertInto('exams')
    .values({
      organization_id: organizationId,
      category_id: category.id,
      exam_level_id: level.id,
      code: EXAM_CODE,
      title: 'Level 1: Junior (demo result)',
      description: null,
      status: 'CLOSED',
      registration_opens_at: new Date(Date.now() - 40 * DAY),
      registration_closes_at: new Date(Date.now() - 31 * DAY),
      starts_at: new Date(Date.now() - 30 * DAY),
      ends_at: new Date(Date.now() - 30 * DAY + 3_600_000),
      duration_minutes: 60,
      total_marks: 100,
      pass_marks: 40,
      snapshot_interval_seconds: null,
      published_at: new Date(Date.now() - 45 * DAY),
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

  const attemptExists = await db
    .selectFrom('exam_attempts')
    .select('id')
    .where('exam_id', '=', exam.id)
    .where('student_id', '=', studentId)
    .executeTakeFirst();
  if (attemptExists) return;

  const started = new Date(Date.now() - 30 * DAY);
  const submitted = new Date(started.getTime() + 50 * 60_000);
  await sql`
    insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
    values (${organizationId}, ${exam.id}, ${studentId}, 'CONFIRMED', ${started})
    on conflict do nothing
  `.execute(db);
  const registration = await sql<{ id: string }>`
    select id from exam_registrations where exam_id = ${exam.id} and student_id = ${studentId}
  `.execute(db);
  const attempt = await sql<{ id: string }>`
    insert into exam_attempts
      (organization_id, exam_id, student_id, registration_id, attempt_number, status,
       started_at, expires_at, submitted_at)
    values (${organizationId}, ${exam.id}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1,
            'SUBMITTED', ${started}, ${new Date(started.getTime() + 3_600_000)}, ${submitted})
    returning id
  `.execute(db);
  const attemptId = attempt.rows[0]?.id ?? '';
  const published = new Date(Date.now() - 20 * DAY);
  await sql`
    insert into results
      (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
       outcome, status, computed_at, published_at)
    values (${organizationId}, ${exam.id}, ${studentId}, ${attemptId}, 100, 40, 40, 'FAIL',
            'PUBLISHED', ${published}, ${published})
  `.execute(db);
  const evaluation = await sql<{ id: string }>`
    insert into exam_evaluations
      (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
       evaluation_version, status, is_active, maximum_marks, score, percentage, result,
       qualification_status, next_level_code)
    values (${organizationId}, ${attemptId}, ${exam.id}, ${studentId}, ${category.id}, 1, 1,
            'COMPLETED', true, 100, 40, 40, 'FAIL', 'NOT_QUALIFIED', 'Level 2')
    returning id
  `.execute(db);
  const evaluationId = evaluation.rows[0]?.id ?? '';
  const sections = [
    { position: 1, name: 'Numbers', percentage: 25, correct: 1, total: 4 },
    { position: 2, name: 'Logic', percentage: 100, correct: 2, total: 2 },
  ];
  for (const section of sections) {
    await sql`
      insert into exam_evaluation_sections
        (evaluation_id, section_position, section_name, maximum_marks, score, percentage,
         total_questions, attempted_count, correct_count, incorrect_count, unanswered_count)
      values (${evaluationId}, ${section.position}, ${section.name}, ${section.total},
              ${section.correct}, ${section.percentage}, ${section.total}, ${section.total},
              ${section.correct}, ${section.total - section.correct}, 0)
    `.execute(db);
  }
  for (const [index, item] of RESULT_QUESTIONS.entries()) {
    await sql`
      insert into exam_evaluation_questions
        (evaluation_id, question_id, position, section_position, question_type, is_correct,
         marks_awarded, final_marks)
      values (${evaluationId}, ${questionIds[index] ?? ''}, ${index + 1}, ${item.section},
              'NUMERIC', ${item.correct}, ${item.correct ? 1 : 0}, ${item.correct ? 1 : 0})
    `.execute(db);
  }
}
