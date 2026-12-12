import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { ImprovementPlanService } from '../../src/modules/improvement-plan/index.js';
import { DbTenantSettingsProvider } from '../../src/modules/system-settings/index.js';
import type { AuditInput, Auditor } from '../../src/observability/audit/audit-service.js';
import { createTestOrganization } from '../helpers/database.js';
import { createRunnerQuestion, type SeededQuestion } from '../helpers/exam-questions.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * The personalised improvement plan (docs/improvement-plan-api.md) against PostgreSQL: generation
 * after publication and its idempotency, who gets (and who cannot read) a plan, material
 * visibility, practice tests on the practice engine, server-side activity rules, refresh and
 * re-ranking, new attempts, and the one-time notification. Results are inserted the way the
 * evaluation engine leaves them. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const BASE = '/api/v1/student/improvement-plan';
const PRACTICE = '/api/v1/student/practice-tests';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface Topic {
  topicId: string | null;
  topicName: string;
  sectionName: string;
  previousScore: number;
  currentScore: number | null;
  priority: 'HIGH' | 'MEDIUM';
  status: 'IN_PROGRESS' | 'ACHIEVED';
  progressPercentage: number;
}
interface Material {
  materialId: string;
  title: string;
  topic: string;
  difficulty: string | null;
  priority: string;
  reason: string;
  progress: { state: string; viewed: boolean; completed: boolean; progressPercentage: number };
}
interface Practice {
  practiceTestId: string;
  title: string;
  topic: string;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  questionCount: number;
  durationMinutes: number;
  bestScore: number | null;
  attempts: number;
  status: string;
}
interface Plan {
  planId: string;
  version: number;
  status: string;
  overallScore: number;
  targetScore: number;
  headline: string;
  strengths: { sectionName: string; scorePercentage: number }[];
  priorityTopics: Topic[];
  recommendedMaterials: Material[];
  practiceTests: Practice[];
  progress: {
    materialsViewed: number;
    materialsTotal: number;
    testsCompleted: number;
    testsTotal: number;
    overall: number;
  };
  unmappedTopics: string[];
  refreshed?: boolean;
}

describe.skipIf(!url)('improvement plan (PostgreSQL)', () => {
  const org = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const audited: AuditInput[] = [];
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let category: string;
  let otherCategory: string;
  let level1: string;
  let level2: string;
  const material: Record<string, string> = {};
  let evalQuestions: Record<'add1' | 'add2' | 'sub1' | 'sub2' | 'pat1' | 'pat2', SeededQuestion>;

  const auditor: Auditor = {
    record: (input: AuditInput) => {
      audited.push(input);
      return Promise.resolve({} as never);
    },
  };
  const plans = () =>
    new ImprovementPlanService({
      db: database.db,
      audit: auditor,
      settings: new DbTenantSettingsProvider({
        db: database.db,
        logger: pino({ level: 'silent' }),
      }),
      timeZone: 'Asia/Kolkata',
    });

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, categoryId: string | null = category): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: null,
        email: `ip.${run}.${n}@example.com`,
        mobile: `+917${run}${n}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    if (role === ROLES.STUDENT) {
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: org,
          school_id: null,
          school_name_other: 'Test School',
          full_name: `Plan Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: categoryId,
          category_status: categoryId ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: categoryId ? null : 'NO_MATCHING_CATEGORY',
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId: org, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }
  async function student(name: string): Promise<string> {
    const principal = await createUser(ROLES.STUDENT);
    principals.set(name, principal);
    return principal.userId;
  }
  const idOf = (name: string) => principals.get(name)?.userId ?? '';

  interface ResultOptions {
    level?: 1 | 2;
    results?: 'PUBLISHED' | 'PROVISIONAL';
    qualification?: 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING_RANKING';
  }

  /**
   * A finished attempt with its stored result and evaluation, as the evaluation engine leaves
   * them: Numbers 25 % (Addition 0 of 2, Subtraction 1 of 2) and Logic 100 % (Patterns 2 of 2).
   */
  async function result(
    studentId: string,
    options: ResultOptions = {},
  ): Promise<{ examId: string; attemptId: string; evaluationId: string }> {
    sequence += 1;
    const qualification = options.qualification ?? 'NOT_QUALIFIED';
    const outcome = qualification === 'QUALIFIED' ? 'PASS' : 'FAIL';
    const resultStatus = options.results ?? 'PUBLISHED';
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: org,
        category_id: category,
        exam_level_id: options.level === 2 ? level2 : level1,
        code: `IP-${run}-${String(sequence)}`,
        title: `Plan exam ${String(sequence)}`,
        status: 'CLOSED',
        starts_at: new Date(Date.now() - 900 * MINUTE),
        ends_at: new Date(Date.now() - 800 * MINUTE),
        duration_minutes: 60,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        fee_required_for_first_attempt: false,
        published_at: new Date(),
        proctoring_enabled: false,
        template_version_id: null,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${org}, ${exam.id}, ${studentId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${org}, ${exam.id}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1, 'SUBMITTED',
        ${new Date(Date.now() - 850 * MINUTE)}, ${new Date(Date.now() - 800 * MINUTE)},
        ${new Date(Date.now() - 810 * MINUTE)})
      returning id
    `.execute(database.db);
    const attemptId = attempt.rows[0]?.id ?? '';
    const marks = outcome === 'PASS' ? 80 : 40;
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${org}, ${exam.id}, ${studentId}, ${attemptId}, 100, ${marks}, ${marks}, ${outcome},
        ${resultStatus}, now(), ${resultStatus === 'PUBLISHED' ? new Date() : null})
    `.execute(database.db);
    const evaluation = await sql<{ id: string }>`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${org}, ${attemptId}, ${exam.id}, ${studentId}, ${category}, 1, 1, 'COMPLETED', true,
              100, ${marks}, ${marks}, ${outcome}, ${qualification}, 'Level 2')
      returning id
    `.execute(database.db);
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
      `.execute(database.db);
    }
    const answers: [SeededQuestion, number, boolean][] = [
      [evalQuestions.add1, 1, false],
      [evalQuestions.add2, 1, false],
      [evalQuestions.sub1, 1, true],
      [evalQuestions.sub2, 1, false],
      [evalQuestions.pat1, 2, true],
      [evalQuestions.pat2, 2, true],
    ];
    let position = 0;
    for (const [question, sectionPosition, correct] of answers) {
      position += 1;
      await sql`
        insert into exam_evaluation_questions
          (evaluation_id, question_id, position, section_position, question_type, is_correct,
           marks_awarded, final_marks)
        values (${evaluationId}, ${question.id}, ${position}, ${sectionPosition}, 'SINGLE_CHOICE',
                ${correct}, ${correct ? 1 : 0}, ${correct ? 1 : 0})
      `.execute(database.db);
    }
    return { examId: exam.id, attemptId, evaluationId };
  }

  /** A student with a generated plan: the result, then the publication hook. */
  async function withPlan(name: string) {
    const id = await student(name);
    const source = await result(id);
    await plans().processExamResults(source.examId);
    return { id, ...source };
  }

  async function addMaterial(
    key: string,
    options: {
      topic: 'Addition' | 'Subtraction' | 'Patterns';
      difficulty: 'EASY' | 'MEDIUM' | 'HARD';
      status?: 'PUBLISHED' | 'DRAFT';
      onlyFor?: string;
      day: number;
    },
  ): Promise<void> {
    const taxonomy = await sql<{ topic_id: string; section_id: string }>`
      select t.id as topic_id, t.section_id
      from study_material_topics t join study_material_sections s on s.id = t.section_id
      where s.organization_id = ${org} and t.name = ${options.topic}
    `.execute(database.db);
    const row = taxonomy.rows[0];
    const status = options.status ?? 'PUBLISHED';
    const created = await database.db
      .insertInto('study_materials')
      .values({
        organization_id: org,
        school_id: null,
        category_id: null,
        exam_level_id: null,
        exam_id: null,
        title: key,
        description: null,
        material_type: 'ARTICLE',
        storage_key: null,
        external_url: null,
        content_type: null,
        size_bytes: null,
        is_published: status === 'PUBLISHED',
        published_at: status === 'PUBLISHED' ? new Date(Date.UTC(2026, 0, options.day)) : null,
        status,
        difficulty: options.difficulty,
        section_id: row?.section_id ?? null,
        topic_id: row?.topic_id ?? null,
        content: 'Read this carefully.',
        file_name: null,
        checksum_sha256: null,
        video_provider: null,
        video_reference: null,
        published_by: null,
        archived_at: null,
        created_by: null,
        updated_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    material[key] = created.id;
    if (options.onlyFor) {
      await sql`insert into study_material_visibility (material_id, visibility_type)
                values (${created.id}, 'SPECIFIC_CATEGORIES')`.execute(database.db);
      await sql`insert into study_material_visibility_categories (material_id, category_id)
                values (${created.id}, ${options.onlyFor})`.execute(database.db);
    }
  }

  // --- http -----------------------------------------------------------------------------------

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse, status: number) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<ErrorBody>().error;
  };
  const planOf = async (who: string, query = '') =>
    data<Plan>(await call(who, 'GET', BASE + query));
  const titles = (items: { title: string }[]) => items.map((item) => item.title).sort();
  const testOf = (plan: Plan, topic: string, difficulty: string) => {
    const found = plan.practiceTests.find(
      (test) => test.topic === topic && test.difficulty === difficulty,
    );
    if (!found) throw new Error(`no ${difficulty} test for ${topic}`);
    return found;
  };
  const rows = <T>(query: { execute: (db: DatabaseHandle['db']) => Promise<{ rows: T[] }> }) =>
    query.execute(database.db).then((value) => value.rows);

  /** Opens a material, lets the reading time pass (by moving the open time back) and completes it. */
  async function readAndComplete(who: string, materialId: string, planId: string) {
    const activity = (body: unknown) =>
      call(who, 'POST', `${BASE}/materials/${materialId}/activity?planId=${planId}`, body);
    data(await activity({ activityType: 'OPENED' }));
    await sql`update student_material_activity set opened_at = opened_at - interval '5 minutes'
              where student_id = ${idOf(who)} and material_id = ${materialId}`.execute(database.db);
    return data<{ progress: Material['progress'] }>(await activity({ activityType: 'COMPLETED' }));
  }

  /** Starts a plan practice test and finishes it with a score, as the practice engine would. */
  async function practise(who: string, practiceTestId: string, percentage: number) {
    const started = data<{ attemptId: string; questionCount: number; resumed: boolean }>(
      await call(who, 'POST', `${PRACTICE}/${practiceTestId}/start`),
      201,
    );
    await sql`
      update practice_attempts
      set status = 'COMPLETED', completed_at = now(), score_percentage = ${percentage},
          score = ${percentage / 10}, total_marks = 10,
          correct_count = ${Math.round(percentage / 10)}
      where id = ${started.attemptId}
    `.execute(database.db);
    return started;
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    const makeCategory = async (code: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: org,
            code: `${code}-${run}`,
            name: `${code} ${run}`,
            min_age: 9,
            max_age: 12,
            min_grade: 4,
            max_grade: 6,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    category = await makeCategory('IP1');
    otherCategory = await makeCategory('IP2');
    const makeLevel = async (code: string, order: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: org, code, name: code, sequence: order })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    level1 = await makeLevel('Level 1', 1);
    level2 = await makeLevel('Level-2', 2);
    await database.db
      .insertInto('practice_test_config')
      .values({
        organization_id: org,
        category_id: category,
        daily_limit: 50,
        total_questions: 5,
        time_per_question_seconds: 30,
      })
      .execute();

    // The library taxonomy and materials.
    const makeSection = async (name: string, order: number) =>
      (
        await database.db
          .insertInto('study_material_sections')
          .values({
            organization_id: org,
            name,
            sort_order: order,
            created_by: null,
            updated_by: null,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const numbers = await makeSection('Numbers', 0);
    const logic = await makeSection('Logic', 1);
    const topicRows = [
      { sectionId: numbers, name: 'Addition' },
      { sectionId: numbers, name: 'Subtraction' },
      { sectionId: logic, name: 'Patterns' },
    ];
    await database.db
      .insertInto('study_material_topics')
      .values(
        topicRows.map((topic, index) => ({
          organization_id: org,
          section_id: topic.sectionId,
          name: topic.name,
          sort_order: index,
          created_by: null,
          updated_by: null,
        })),
      )
      .execute();
    await addMaterial('Addition basics', { topic: 'Addition', difficulty: 'EASY', day: 5 });
    await addMaterial('Addition intermediate', { topic: 'Addition', difficulty: 'MEDIUM', day: 4 });
    await addMaterial('Addition challenge', { topic: 'Addition', difficulty: 'HARD', day: 3 });
    await addMaterial('Addition draft', {
      topic: 'Addition',
      difficulty: 'EASY',
      status: 'DRAFT',
      day: 6,
    });
    await addMaterial('Addition other category', {
      topic: 'Addition',
      difficulty: 'EASY',
      onlyFor: otherCategory,
      day: 7,
    });
    await addMaterial('Subtraction basics', { topic: 'Subtraction', difficulty: 'EASY', day: 5 });
    await addMaterial('Subtraction intermediate', {
      topic: 'Subtraction',
      difficulty: 'MEDIUM',
      day: 4,
    });

    // The questions the results refer to, and a practice pool around them.
    const question = (topic: string, difficulty: 'EASY' | 'MEDIUM' | 'HARD' = 'MEDIUM') =>
      createRunnerQuestion(database.db, {
        organizationId: org,
        categoryId: category,
        topic,
        difficulty,
      });
    evalQuestions = {
      add1: await question('Addition'),
      add2: await question('Addition'),
      sub1: await question('Subtraction'),
      sub2: await question('Subtraction'),
      pat1: await question('Patterns'),
      pat2: await question('Patterns'),
    };
    for (let index = 0; index < 6; index += 1) {
      await question('Addition', 'EASY');
      await question('Addition', 'MEDIUM');
      await question('Subtraction', 'EASY');
    }

    const built = await buildTestApp({
      env: { ...env, PUBLIC_SITE_ORGANIZATION_ID: org, PUBLIC_SITE_TIME_ZONE: 'Asia/Kolkata' },
      dbSettings: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN, null));
  }, 60_000);

  afterAll(async () => {
    await sql`delete from system_settings where organization_id = ${org}`.execute(database.db);
    await app.close();
    await database.close();
  });

  // --- generation ------------------------------------------------------------------------------

  it('generates the plan when the result is published, with a single notification', async () => {
    const id = await student('ann');
    // Provisional results get no plan; publication does.
    const source = await result(id, { results: 'PROVISIONAL' });
    expect(await plans().processExamResults(source.examId)).toEqual({
      created: 0,
    });
    expect(errorOf(await call('ann', 'GET', BASE), 404).code).toBe(
      'IMPROVEMENT_PLAN_NOT_AVAILABLE',
    );
    await sql`update results set status = 'PUBLISHED', published_at = now()
              where attempt_id = ${source.attemptId}`.execute(database.db);
    expect(await plans().processExamResults(source.examId)).toEqual({ created: 1 });

    const plan = await planOf('ann');
    expect(plan).toMatchObject({
      version: 1,
      status: 'ACTIVE',
      overallScore: 40,
      targetScore: 70,
      strengths: [{ sectionName: 'Logic', scorePercentage: 100 }],
      unmappedTopics: [],
      progress: { materialsViewed: 0, testsCompleted: 0, overall: 0 },
    });
    expect(plan.headline).toMatch(/plan is ready/i);
    expect(
      plan.priorityTopics.map((topic) => [topic.topicName, topic.priority, topic.previousScore]),
    ).toEqual([
      ['Addition', 'HIGH', 0],
      ['Subtraction', 'MEDIUM', 50],
    ]);
    expect(plan.priorityTopics[0]).toMatchObject({ currentScore: null, progressPercentage: 0 });
    // Only the easiest tier of what the student may see: no draft, no other category's material.
    expect(titles(plan.recommendedMaterials)).toEqual(['Addition basics', 'Subtraction basics']);
    expect(plan.recommendedMaterials[0]).toMatchObject({
      title: 'Addition basics',
      priority: 'HIGH',
      reason: 'Builds the basics of Addition',
      progress: { state: 'NOT_STARTED', viewed: false, completed: false },
    });
    expect(
      plan.practiceTests.map((test) => [test.topic, test.difficulty, test.questionCount]).sort(),
    ).toEqual([
      ['Addition', 'EASY', 6],
      ['Addition', 'MEDIUM', 8],
      ['Subtraction', 'EASY', 6],
    ]);
    expect(plan.practiceTests.every((test) => test.status === 'RECOMMENDED')).toBe(true);

    const notifications = await rows<{ title: string; link: string; category: string }>(
      sql`select title, link, category from notifications
          where user_id = ${id} and category = 'IMPROVEMENT_PLAN'`,
    );
    expect(notifications).toEqual([
      {
        title: 'Your improvement plan is ready!',
        link: '/app/student/improvement-plan',
        category: 'IMPROVEMENT_PLAN',
      },
    ]);
    expect(
      audited.some(
        (event) =>
          event.action === 'improvement-plan.plan.generated' && event.resource.id === plan.planId,
      ),
    ).toBe(true);
  });

  it('is idempotent: a repeat changes nothing, and generate on request returns the same plan', async () => {
    const first = await withPlan('bea');
    const before = await planOf('bea');
    expect(await plans().processExamResults(first.examId)).toEqual({ created: 0 });
    await plans().reconcileAttempt(first.attemptId);
    const again = data<{ planId: string; created: boolean; priorityTopics: Topic[] }>(
      await call('bea', 'POST', `${BASE}/generate`, { attemptId: first.attemptId }),
    );
    expect(again).toMatchObject({ planId: before.planId, created: false });
    expect(again.priorityTopics).toHaveLength(2);
    expect(
      await rows(sql`select 1 from student_improvement_plans where student_id = ${first.id}`),
    ).toHaveLength(1);
    expect(
      await rows(sql`select 1 from student_improvement_topics where plan_id = ${before.planId}`),
    ).toHaveLength(2);
    expect(
      await rows(sql`select 1 from notifications where user_id = ${first.id}
                     and category = 'IMPROVEMENT_PLAN'`),
    ).toHaveLength(1);

    // A student whose result is published but whose hook never ran: generating on request works.
    const late = await student('cora');
    const source = await result(late);
    const created = data<{ planId: string; created: boolean }>(
      await call('cora', 'POST', `${BASE}/generate`, { attemptId: source.attemptId }),
      201,
    );
    expect(created.created).toBe(true);
    expect((await planOf('cora')).planId).toBe(created.planId);
  });

  it('gives a qualified student no plan, and says why', async () => {
    const id = await student('dev');
    const source = await result(id, { qualification: 'QUALIFIED' });
    expect(await plans().processExamResults(source.examId)).toEqual({ created: 0 });
    const error = errorOf(await call('dev', 'GET', BASE), 404);
    expect(error).toMatchObject({
      code: 'IMPROVEMENT_PLAN_NOT_AVAILABLE',
      details: [{ field: 'reason', issue: 'QUALIFIED' }],
    });
    expect(
      errorOf(await call('dev', 'POST', `${BASE}/generate`, { attemptId: source.attemptId }), 404)
        .code,
    ).toBe('IMPROVEMENT_PLAN_NOT_AVAILABLE');
    expect(
      await rows(sql`select 1 from student_improvement_plans where student_id = ${id}`),
    ).toHaveLength(0);
    // A student with no result at all.
    await student('eve');
    expect(errorOf(await call('eve', 'GET', BASE), 404).details).toEqual([
      { field: 'reason', issue: 'NO_RESULT' },
    ]);
  });

  it('keeps every plan private to its student', async () => {
    const owner = await withPlan('fay');
    const plan = await planOf('fay');
    await student('gus');
    const test = plan.practiceTests[0];
    const stolen = [
      call('gus', 'GET', `${BASE}?planId=${plan.planId}`),
      call('gus', 'GET', `${BASE}/topics?planId=${plan.planId}`),
      call('gus', 'GET', `${BASE}/materials?planId=${plan.planId}`),
      call('gus', 'GET', `${BASE}/progress?planId=${plan.planId}`),
      call('gus', 'POST', `${BASE}/refresh?planId=${plan.planId}`),
      call(
        'gus',
        'POST',
        `${BASE}/materials/${plan.recommendedMaterials[0]?.materialId ?? ''}/activity?planId=${plan.planId}`,
        { activityType: 'OPENED' },
      ),
      call('gus', 'POST', `${PRACTICE}/${test?.practiceTestId ?? ''}/start`),
      call('gus', 'POST', `${BASE}/generate`, { attemptId: owner.attemptId }),
    ];
    for (const response of await Promise.all(stolen)) {
      expect(response.statusCode, response.body).toBe(404);
      expect(response.body).not.toContain(plan.planId);
    }
    // No session, and a role that is not a student.
    expect((await call(null, 'GET', BASE)).statusCode).toBe(401);
    expect((await call('portal', 'GET', BASE)).statusCode).toBe(403);
    expect(
      (await call('portal', 'POST', `${BASE}/generate`, { attemptId: owner.attemptId })).statusCode,
    ).toBe(403);
    expect((await call('gus', 'POST', `${BASE}/generate`, { attemptId: 'nope' })).statusCode).toBe(
      400,
    );
    expect((await call('gus', 'GET', `${BASE}?planId=${randomUUID()}`)).statusCode).toBe(404);
  });

  // --- materials ------------------------------------------------------------------------------

  it('lists only the materials the student may see, and drops one that is hidden later', async () => {
    await withPlan('hal');
    const list = await call('hal', 'GET', `${BASE}/materials`);
    const body = list.json<{
      data: Material[];
      meta: { pagination: { totalItems: number; pageSize: number } };
    }>();
    expect(list.statusCode).toBe(200);
    expect(titles(body.data)).toEqual(['Addition basics', 'Subtraction basics']);
    expect(body.meta.pagination.totalItems).toBe(2);
    // Nothing that locates the file leaks.
    expect(list.body).not.toMatch(/storage|external_url|externalUrl|Read this carefully/i);
    const paged = (await call('hal', 'GET', `${BASE}/materials?pageSize=1&page=2`)).json<{
      data: Material[];
      meta: { pagination: { totalItems: number; pageSize: number } };
    }>();
    expect(paged.data).toHaveLength(1);
    expect(paged.meta.pagination).toMatchObject({ totalItems: 2, pageSize: 1 });
    const filtered = (await call('hal', 'GET', `${BASE}/materials?difficulty=HARD`)).json<{
      data: Material[];
    }>();
    expect(filtered.data).toEqual([]);

    // The library hides a material after it was recommended: it disappears from the plan.
    const hidden = material['Subtraction basics'] ?? '';
    await sql`update study_materials set status = 'ARCHIVED', is_published = false,
              archived_at = now() where id = ${hidden}`.execute(database.db);
    try {
      const after = await planOf('hal');
      expect(titles(after.recommendedMaterials)).toEqual(['Addition basics']);
      expect(
        titles((await call('hal', 'GET', `${BASE}/materials`)).json<{ data: Material[] }>().data),
      ).toEqual(['Addition basics']);
      expect(
        errorOf(
          await call('hal', 'POST', `${BASE}/materials/${hidden}/activity`, {
            activityType: 'OPENED',
          }),
          404,
        ).code,
      ).toBe('IMPROVEMENT_PLAN_NOT_FOUND');
    } finally {
      await sql`update study_materials set status = 'PUBLISHED', is_published = true,
                archived_at = null where id = ${hidden}`.execute(database.db);
    }
    expect(titles((await planOf('hal')).recommendedMaterials)).toEqual([
      'Addition basics',
      'Subtraction basics',
    ]);
  });

  it('applies the activity rules on the server, so a completion cannot be made up', async () => {
    await withPlan('ivy');
    const { planId } = await planOf('ivy');
    const id = material['Addition basics'] ?? '';
    const activity = (body: unknown, target = id) =>
      call('ivy', 'POST', `${BASE}/materials/${target}/activity`, body);
    const progressOf = async (body: unknown) =>
      data<{ progress: Material['progress'] }>(await activity(body)).progress;

    // Completing without ever opening it.
    expect(errorOf(await activity({ activityType: 'COMPLETED' }), 422).code).toBe(
      'ACTIVITY_NOT_ELIGIBLE',
    );
    // Nothing but the activity is accepted from the client.
    expect((await activity({ activityType: 'OPENED', score: 100 })).statusCode).toBe(400);
    expect((await activity({ activityType: 'PROGRESS', progressPercentage: 101 })).statusCode).toBe(
      400,
    );
    expect((await activity({ activityType: 'DONE' })).statusCode).toBe(400);
    // A material that is not part of the plan.
    expect(
      errorOf(await activity({ activityType: 'OPENED' }, material['Addition challenge'] ?? ''), 404)
        .code,
    ).toBe('IMPROVEMENT_PLAN_NOT_FOUND');

    expect(await progressOf({ activityType: 'OPENED' })).toMatchObject({
      state: 'NOT_STARTED',
      viewed: true,
      completed: false,
    });
    // Opened a moment ago: too soon to be "done".
    expect(errorOf(await activity({ activityType: 'COMPLETED' }), 422).code).toBe(
      'ACTIVITY_NOT_ELIGIBLE',
    );
    expect(await progressOf({ activityType: 'PROGRESS', progressPercentage: 40 })).toMatchObject({
      state: 'STARTED',
      progressPercentage: 40,
    });
    // Progress never goes back.
    expect(
      (await progressOf({ activityType: 'PROGRESS', progressPercentage: 10 })).progressPercentage,
    ).toBe(40);

    await sql`update student_material_activity set opened_at = opened_at - interval '5 minutes'
              where student_id = ${idOf('ivy')} and material_id = ${id}`.execute(database.db);
    const done = data<{ materialId: string; progress: Material['progress'] }>(
      await activity({ activityType: 'COMPLETED' }),
    );
    expect(done).toMatchObject({
      materialId: id,
      progress: { state: 'COMPLETED', viewed: true, completed: true, progressPercentage: 100 },
    });
    // Repeating it, or trying to go back, changes nothing.
    expect((await progressOf({ activityType: 'COMPLETED' })).state).toBe('COMPLETED');
    expect((await progressOf({ activityType: 'OPENED' })).state).toBe('COMPLETED');
    expect(
      await rows<{ status: string }>(
        sql`select status from improvement_plan_materials where plan_id = ${planId}
            and material_id = ${id}`,
      ),
    ).toEqual([{ status: 'COMPLETED' }]);

    const view = await planOf('ivy');
    expect(view.progress).toMatchObject({ materialsViewed: 1, materialsTotal: 2 });
    expect(view.progress.overall).toBeGreaterThan(0);
    expect(view.progress.overall).toBeLessThan(100);
  });

  // --- practice tests ---------------------------------------------------------------------------

  it('starts a plan practice test on the practice engine and counts only evaluated attempts', async () => {
    await withPlan('jan');
    const plan = await planOf('jan');
    const easy = testOf(plan, 'Addition', 'EASY');
    const started = data<{
      attemptId: string;
      practiceTestId: string;
      questionCount: number;
      durationMinutes: number;
      resumed: boolean;
      startedAt: string;
    }>(await call('jan', 'POST', `${PRACTICE}/${easy.practiceTestId}/start`), 201);
    expect(started).toMatchObject({
      practiceTestId: easy.practiceTestId,
      questionCount: 6,
      resumed: false,
    });
    expect(started.durationMinutes).toBe(easy.durationMinutes);
    const stored = await rows<{
      improvement_test_id: string;
      student_id: string;
      total_questions: number;
    }>(
      sql`select improvement_test_id, student_id, total_questions from practice_attempts
          where id = ${started.attemptId}`,
    );
    expect(stored).toEqual([
      { improvement_test_id: easy.practiceTestId, student_id: idOf('jan'), total_questions: 6 },
    ]);
    // Only the topic's EASY questions were drawn.
    const drawn = await rows<{ topic: string; difficulty: string }>(
      sql`select q.topic, q.difficulty from practice_attempt_questions pq
          join questions q on q.id = pq.question_id where pq.attempt_id = ${started.attemptId}`,
    );
    expect(drawn).toHaveLength(6);
    expect(drawn.every((row) => row.topic === 'Addition' && row.difficulty === 'EASY')).toBe(true);

    // Starting again resumes the same attempt; another test cannot start meanwhile.
    expect(
      data<{ attemptId: string; resumed: boolean }>(
        await call('jan', 'POST', `${PRACTICE}/${easy.practiceTestId}/start`),
      ),
    ).toMatchObject({ attemptId: started.attemptId, resumed: true });
    expect(
      errorOf(
        await call(
          'jan',
          'POST',
          `${PRACTICE}/${testOf(plan, 'Subtraction', 'EASY').practiceTestId}/start`,
        ),
        409,
      ).code,
    ).toBe('PRACTICE_TEST_NOT_AVAILABLE');

    // Unfinished: nothing counts yet.
    expect((await planOf('jan')).progress).toMatchObject({ testsCompleted: 0, overall: 0 });
    expect(
      data<{ practice: { testsCompleted: number } }>(await call('jan', 'GET', `${BASE}/progress`))
        .practice.testsCompleted,
    ).toBe(0);

    await sql`update practice_attempts set status = 'COMPLETED', completed_at = now(),
              score_percentage = 80, score = 4.8, total_marks = 6
              where id = ${started.attemptId}`.execute(database.db);
    const progress = data<{
      practice: {
        testsCompleted: number;
        bestScore: number;
        latestScore: number;
        improvement: number | null;
      };
      topics: Topic[];
    }>(await call('jan', 'GET', `${BASE}/progress`));
    expect(progress.practice).toMatchObject({
      testsCompleted: 1,
      bestScore: 80,
      latestScore: 80,
      improvement: null,
    });
    const addition = progress.topics.find((topic) => topic.topicName === 'Addition');
    expect(addition).toMatchObject({ currentScore: 80 });
    // 0 -> 80 against a target of 70: the practice part is complete, the materials not started.
    expect(addition?.progressPercentage).toBe(70);
    const history = data<{ topic: string; score: number; practiceTestId: string }[]>(
      await call('jan', 'GET', `${BASE}/progress/history`),
    );
    expect(history).toMatchObject([
      { topic: 'Addition', score: 80, practiceTestId: easy.practiceTestId },
    ]);
    expect(
      (await planOf('jan')).practiceTests.find(
        (test) => test.practiceTestId === easy.practiceTestId,
      ),
    ).toMatchObject({ status: 'COMPLETED', bestScore: 80, attempts: 1 });
    // Counted once, however often it is read.
    expect(
      await rows(sql`select 1 from student_practice_progress where student_id = ${idOf('jan')}`),
    ).toHaveLength(1);

    // Not a plan test: not counted.
    await sql`insert into practice_attempts
                (organization_id, student_id, category_id, test_type, title, status, completed_at,
                 total_questions, score_percentage, score, total_marks)
              values (${org}, ${idOf('jan')}, ${category}, 'PRACTICE', 'Free practice',
                      'COMPLETED', now(), 5, 100, 5, 5)`.execute(database.db);
    expect((await planOf('jan')).progress.testsCompleted).toBe(1);
  });

  // --- refresh ------------------------------------------------------------------------------------

  it('refreshes only when something is new, re-ranks topics and advances the recommendations', async () => {
    await withPlan('kim');
    const plan = await planOf('kim');
    const revisions = () =>
      rows<{ revision: number }>(
        sql`select revision from student_improvement_plan_snapshots where plan_id = ${plan.planId}
            order by revision`,
      );

    // Nothing new: a no-op that writes nothing.
    const idle = data<Plan>(await call('kim', 'POST', `${BASE}/refresh`));
    expect(idle.refreshed).toBe(false);
    expect(await revisions()).toEqual([{ revision: 1 }]);

    // A completed material: its next one (the next difficulty) takes its place.
    await readAndComplete('kim', material['Addition basics'] ?? '', plan.planId);
    const first = data<Plan>(await call('kim', 'POST', `${BASE}/refresh`));
    expect(first.refreshed).toBe(true);
    expect(titles(first.recommendedMaterials)).toEqual([
      'Addition intermediate',
      'Subtraction basics',
    ]);
    expect(await revisions()).toEqual([{ revision: 1 }, { revision: 2 }]);
    expect(data<Plan>(await call('kim', 'POST', `${BASE}/refresh`)).refreshed).toBe(false);
    expect(await revisions()).toHaveLength(2);

    // 65 % in Addition: no longer a top priority.
    await practise('kim', testOf(plan, 'Addition', 'EASY').practiceTestId, 65);
    const second = data<Plan>(await call('kim', 'POST', `${BASE}/refresh`));
    expect(second.refreshed).toBe(true);
    const addition = second.priorityTopics.find((topic) => topic.topicName === 'Addition');
    expect(addition).toMatchObject({ priority: 'MEDIUM', status: 'IN_PROGRESS', currentScore: 65 });

    // Two more evaluated practice tests refresh the plan by themselves when it is opened.
    await practise('kim', testOf(plan, 'Addition', 'MEDIUM').practiceTestId, 72);
    await practise('kim', testOf(plan, 'Subtraction', 'EASY').practiceTestId, 55);
    const auto = await planOf('kim');
    const topics = Object.fromEntries(auto.priorityTopics.map((topic) => [topic.topicName, topic]));
    expect(topics.Addition).toMatchObject({ status: 'ACHIEVED', currentScore: 72 });
    expect(topics.Subtraction).toMatchObject({ status: 'IN_PROGRESS', currentScore: 55 });
    expect(Number((await revisions()).at(-1)?.revision)).toBeGreaterThanOrEqual(4);
    // A completed easier test leads to a harder one.
    expect(
      auto.practiceTests.some(
        (test) => test.topic === 'Subtraction' && test.difficulty === 'MEDIUM',
      ),
    ).toBe(true);
  });

  // --- new attempts ---------------------------------------------------------------------------------

  it('replaces the plan when the student fails again, and closes it when they qualify', async () => {
    const first = await withPlan('lee');
    const v1 = await planOf('lee');
    const old = v1.practiceTests[0];

    const second = await result(first.id);
    await plans().processExamResults(second.examId);
    const v2 = await planOf('lee');
    expect(v2).toMatchObject({ version: 2, status: 'ACTIVE' });
    expect(v2.planId).not.toBe(v1.planId);
    const listed = data<{ planId: string; version: number; status: string }[]>(
      await call('lee', 'GET', `${BASE}/plans`),
    );
    expect(listed.map((item) => [item.version, item.status])).toEqual([
      [2, 'ACTIVE'],
      [1, 'SUPERSEDED'],
    ]);
    expect(
      await rows(sql`select 1 from student_improvement_plans where student_id = ${first.id}
                     and status = 'ACTIVE'`),
    ).toHaveLength(1);
    expect((await planOf('lee', `?planId=${v1.planId}`)).status).toBe('SUPERSEDED');
    // The old plan can still be read, but nothing on it can be started or refreshed.
    expect(
      errorOf(await call('lee', 'POST', `${PRACTICE}/${old?.practiceTestId ?? ''}/start`), 409)
        .code,
    ).toBe('PRACTICE_TEST_NOT_AVAILABLE');
    expect(
      errorOf(await call('lee', 'POST', `${BASE}/refresh?planId=${v1.planId}`), 409).code,
    ).toBe('PLAN_NOT_ACTIVE');
    // Two notifications: one per plan.
    expect(
      await rows(sql`select 1 from notifications where user_id = ${first.id}
                     and category = 'IMPROVEMENT_PLAN'`),
    ).toHaveLength(2);

    // Qualifying later makes the active plan pointless.
    const third = await result(first.id, { qualification: 'QUALIFIED' });
    await plans().processExamResults(third.examId);
    expect(
      await rows(sql`select 1 from student_improvement_plans where student_id = ${first.id}
                     and status = 'ACTIVE'`),
    ).toHaveLength(0);
  });

  it('cancels the plan when a re-evaluation qualifies the student, and restores it if reversed', async () => {
    const own = await withPlan('mia');
    const before = await planOf('mia');
    const flip = async (qualification: string) => {
      await sql`update exam_evaluations set qualification_status = ${qualification}
                where attempt_id = ${own.attemptId}`.execute(database.db);
      await sql`update results set outcome = ${qualification === 'QUALIFIED' ? 'PASS' : 'FAIL'}
                where attempt_id = ${own.attemptId}`.execute(database.db);
      await plans().reconcileAttempt(own.attemptId);
    };
    await flip('QUALIFIED');
    expect(
      await rows<{ status: string }>(
        sql`select status from student_improvement_plans where id = ${before.planId}`,
      ),
    ).toEqual([{ status: 'CANCELLED' }]);
    await flip('NOT_QUALIFIED');
    const restored = await planOf('mia');
    expect(restored.planId).toBe(before.planId);
    expect(restored.status).toBe('ACTIVE');
    expect(
      await rows(sql`select 1 from student_improvement_plans where student_id = ${own.id}`),
    ).toHaveLength(1);
  });

  // --- notification --------------------------------------------------------------------------------

  it('sends the notification once, and a failed send is retried by the sweep', async () => {
    const id = await student('ned');
    const source = await result(id);
    const trigger = `fail_ip_${run}`;
    await sql`create function ${sql.raw(trigger)}() returns trigger as $$
      begin
        if new.user_id = '${sql.raw(id)}'::uuid then raise exception 'notification store down'; end if;
        return new;
      end $$ language plpgsql`.execute(database.db);
    await sql`create trigger ${sql.raw(trigger)} before insert on notifications
      for each row execute function ${sql.raw(trigger)}()`.execute(database.db);
    try {
      await plans().processExamResults(source.examId);
    } finally {
      await sql`drop trigger ${sql.raw(trigger)} on notifications`.execute(database.db);
      await sql`drop function ${sql.raw(trigger)}()`.execute(database.db);
    }
    const sent = () =>
      rows(
        sql`select 1 from notifications where user_id = ${id} and category = 'IMPROVEMENT_PLAN'`,
      );
    // The plan exists, the notification does not (and is not marked as sent).
    expect((await planOf('ned')).status).toBe('ACTIVE');
    expect(await sent()).toHaveLength(0);
    expect(
      await rows<{ notified_at: Date | null }>(
        sql`select notified_at from student_improvement_plans where student_id = ${id}`,
      ),
    ).toEqual([{ notified_at: null }]);

    await plans().processPending();
    expect(await sent()).toHaveLength(1);
    await plans().processPending();
    await plans().processExamResults(source.examId);
    expect(await sent()).toHaveLength(1);
  });

  it('lets the sweep create a plan whose publication hook never ran', async () => {
    const id = await student('opal');
    await result(id);
    await plans().processPending();
    expect((await planOf('opal')).status).toBe('ACTIVE');
    await plans().processPending();
    expect(
      await rows(sql`select 1 from student_improvement_plans where student_id = ${id}`),
    ).toHaveLength(1);
  });

  // --- configuration ----------------------------------------------------------------------------------

  it('uses the organization configuration and snapshots it into the plan', async () => {
    await withPlan('pat');
    const earlier = await planOf('pat');
    await sql`insert into system_settings (scope, organization_id, key, value)
              values ('ORGANIZATION', ${org}, 'improvement-plan.config',
                      ${JSON.stringify({
                        weakThresholdPercentage: 30,
                        criticalThresholdPercentage: 10,
                        targetScorePercentage: 50,
                      })}::jsonb)`.execute(database.db);
    try {
      const id = await student('quin');
      const source = await result(id);
      await plans().processExamResults(source.examId);
      const plan = await planOf('quin');
      // Subtraction (50 %) is not a weak topic any more; Addition (0 %) is a priority.
      expect(plan.targetScore).toBe(50);
      expect(plan.priorityTopics.map((topic) => [topic.topicName, topic.priority])).toEqual([
        ['Addition', 'HIGH'],
      ]);
      expect(plan.strengths.map((item) => item.sectionName)).toEqual(['Logic']);
      const snapshot = await rows<{ config_snapshot: { targetScorePercentage: number } }>(
        sql`select config_snapshot from student_improvement_plans where id = ${plan.planId}`,
      );
      expect(snapshot[0]?.config_snapshot.targetScorePercentage).toBe(50);
      // A plan made before the change keeps the configuration it was made with.
      const kept = await planOf('pat');
      expect(kept.planId).toBe(earlier.planId);
      expect(kept.targetScore).toBe(70);
    } finally {
      await sql`delete from system_settings where organization_id = ${org}
                and key = 'improvement-plan.config'`.execute(database.db);
    }
  });
});
