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
import { ReattemptEligibility } from '../../src/modules/reattempt/index.js';
import { addDays, dayInZone, formatDay } from '../../src/modules/reattempt/reattempt.rules.js';
import { createTestOrganization } from '../helpers/database.js';
import { attachExamQuestions, createRunnerQuestion } from '../helpers/exam-questions.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Level 1 re-attempt (docs/reattempt-api.md) against PostgreSQL: the admin rules and grants,
 * eligibility for every reason code, registration (free and paid), the exam start with fresh
 * questions, and the question exposure history. Set TEST_DATABASE_URL to enable. Users are
 * injected with an `x-test-user` header; APP_ENV=local exposes the mock checkout route.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const DAY = 86_400_000;
const ADMIN = '/api/v1/admin/exams/level-1';
const STUDENT = '/api/v1/student/exams/level-1';
const EXAMS = '/api/v1/student/exams';
const TIME_ZONE = 'Asia/Kolkata';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface Rule {
  ruleId: string | null;
  version: number;
  source: 'DEFAULT' | 'EXAM' | 'LEVEL';
  examId: string | null;
  maxAttempts: number;
  coolingPeriodDays: number;
  minimumGapDays: number;
  eligibilityCycleMode: 'NEXT_CYCLE' | 'ANY_UPCOMING_CYCLE';
  reattemptFee: number;
  freeReattempt: boolean;
  questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN' | 'ALLOW_REUSE';
  reuseFallback: 'STRICT_EXCLUSION' | 'ALLOW_LIMITED_REUSE';
  limitedReuseCount: number;
  autoEligibleAfterFail: boolean;
  changed?: boolean;
  history?: Rule[];
}
interface Eligibility {
  eligible: boolean;
  reasonCode: string | null;
  message: string | null;
  previousAttempts: number;
  maxAttempts: number;
  remainingAttempts: number;
  coolingPeriod: { requiredDays: number; completedDays: number; eligibleFrom: string | null };
  lastAttempt: { attemptNumber: number; examName: string; result: string } | null;
  nextEligibleExam: { examId: string; name: string } | null;
  fee: { amount: number; currency: string; required: boolean; free: boolean };
  activeRegistration: { registrationId: string; status: string } | null;
  ruleVersion: number;
}
interface Payment {
  paymentId: string;
  orderId: string;
  gatewayOrderId: string;
  amount: number;
  checkoutRequired: boolean;
}
interface Registered {
  registrationId: string;
  attemptNumber: number;
  examId: string;
  paymentRequired: boolean;
  status: string;
  payment: Payment | null;
}
interface Detail {
  registrationId: string;
  status: string;
  paymentStatus: string;
  registrationType: string;
  attemptNumber: number;
  examAccess: boolean;
}
interface HistoryItem {
  attemptNumber: number;
  examId: string;
  status: string;
  result: string | null;
  resultPublished: boolean;
}

describe.skipIf(!url)('level 1 re-attempt (PostgreSQL)', () => {
  const org = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome?: string }[];
  let sequence = 0;
  let cycleCount = 0;
  let category: string;
  let otherCategory: string;
  let level1: string;
  let level2: string;

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, categoryId: string | null = category): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: null,
        email: `ra.${run}.${n}@example.com`,
        mobile: `+916${run}${n}`,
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
          full_name: `Reattempt Student ${n}`,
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
  async function student(name: string, categoryId: string | null = category): Promise<string> {
    const principal = await createUser(ROLES.STUDENT, categoryId);
    principals.set(name, principal);
    // The registration fee of the account (a check of the exam start).
    await database.db
      .insertInto('payments')
      .values({
        organization_id: org,
        school_id: null,
        student_id: principal.userId,
        purpose: 'REGISTRATION_FEE',
        exam_registration_id: null,
        amount: '100.00',
        status: 'SUCCEEDED',
        provider: 'mock',
        idempotency_key: `ra-${randomUUID()}`,
        paid_at: new Date(),
      })
      .execute();
    return principal.userId;
  }
  const idOf = (name: string) => principals.get(name)?.userId ?? '';

  /** A published question bank entry of the category, tagged with `topic`. */
  async function bank(topic: string, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      ids.push(
        (
          await createRunnerQuestion(database.db, {
            organizationId: org,
            categoryId: category,
            topic,
            type: 'NUMERIC',
          })
        ).id,
      );
    }
    return ids;
  }

  async function templateVersion(topic: string, count: number): Promise<string> {
    const template = await database.db
      .insertInto('exam_templates')
      .values({ organization_id: org })
      .returning('id')
      .executeTakeFirstOrThrow();
    const version = await database.db
      .insertInto('exam_template_versions')
      .values({
        organization_id: org,
        template_id: template.id,
        version_number: 1,
        status: 'DRAFT',
        name: `Reattempt template ${run}`,
        category_id: category,
        exam_level_id: level1,
        template_type: 'ACTUAL',
        duration_minutes: 45,
        navigation_mode: 'FREE',
        negative_marking_enabled: false,
        negative_marks: null,
        overall_pass_percentage: null,
        progression_type: 'NONE',
        progression_value: null,
        validation: null,
        validated_at: null,
        published_at: null,
        published_by: null,
        created_by: null,
        updated_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`
      insert into exam_template_sections
        (version_id, position, name, question_count, topics, marks_per_question)
      values (${version.id}, 1, 'Numbers', ${count}, ${JSON.stringify([topic])}::jsonb, 1)
    `.execute(database.db);
    await sql`
      update exam_template_versions set status = 'PUBLISHED', published_at = now()
      where id = ${version.id}
    `.execute(database.db);
    return version.id;
  }

  interface ExamOptions {
    status?: 'PUBLISHED' | 'CLOSED';
    startsInDays?: number;
    categoryId?: string;
    levelId?: string;
    /** A fixed paper (the same for everybody). */
    fixed?: string[];
    templateVersionId?: string;
  }
  async function createExam(options: ExamOptions = {}): Promise<string> {
    sequence += 1;
    const startsInDays = options.startsInDays ?? 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: org,
        category_id: options.categoryId ?? category,
        exam_level_id: options.levelId ?? level1,
        code: `RA-${run}-${String(sequence)}`,
        title: `Level 1 cycle ${String(sequence)}`,
        status: options.status ?? 'PUBLISHED',
        registration_opens_at: new Date(Date.now() - 400 * DAY),
        registration_closes_at: new Date(Date.now() + (startsInDays - 0.5) * DAY),
        starts_at: new Date(Date.now() + startsInDays * DAY),
        ends_at: new Date(Date.now() + startsInDays * DAY + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: false,
        template_version_id: options.templateVersionId ?? null,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (options.fixed) {
      await attachExamQuestions(
        database.db,
        row.id,
        options.fixed.map((id) => ({ id })),
      );
    }
    return row.id;
  }

  /**
   * An upcoming Level 1 cycle for the main category. Each is earlier than the previous one, so
   * the newest cycle is the first one a NEXT_CYCLE student is offered.
   */
  async function cycle(options: Omit<ExamOptions, 'startsInDays'> = {}): Promise<string> {
    cycleCount += 1;
    return createExam({ ...options, startsInDays: 3000 - cycleCount * 10 });
  }

  /** The cycle is now running, so the student can start it. */
  async function openNow(examId: string): Promise<void> {
    await database.db
      .updateTable('exams')
      .set({
        starts_at: new Date(Date.now() - 5 * MINUTE),
        ends_at: new Date(Date.now() + 120 * MINUTE),
        registration_closes_at: new Date(Date.now() - 6 * MINUTE),
      })
      .where('id', '=', examId)
      .execute();
  }

  interface FirstAttempt {
    daysAgo?: number;
    state?: 'NOT_QUALIFIED' | 'QUALIFIED' | 'NOT_PUBLISHED';
    /** Questions the student saw, oldest first (one day apart, ending `daysAgo`). */
    questionIds?: string[];
  }
  /** A finished Level 1 attempt with its stored result, as the evaluation engine leaves them. */
  async function finishedAttempt(
    studentId: string,
    options: FirstAttempt = {},
  ): Promise<{ examId: string; attemptId: string; registrationId: string }> {
    const daysAgo = options.daysAgo ?? 60;
    const state = options.state ?? 'NOT_QUALIFIED';
    const exam = await createExam({ status: 'CLOSED', startsInDays: -daysAgo - 1 });
    const submitted = new Date(Date.now() - daysAgo * DAY);
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${org}, ${exam}, ${studentId}, 'CONFIRMED', ${submitted}) returning id
    `.execute(database.db);
    const registrationId = registration.rows[0]?.id ?? '';
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${org}, ${exam}, ${studentId}, ${registrationId}, 1, 'SUBMITTED',
        ${new Date(submitted.getTime() - 45 * MINUTE)}, ${submitted}, ${submitted})
      returning id
    `.execute(database.db);
    const attemptId = attempt.rows[0]?.id ?? '';
    const passed = state === 'QUALIFIED';
    const published = state !== 'NOT_PUBLISHED';
    const marks = passed ? 80 : 40;
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${org}, ${exam}, ${studentId}, ${attemptId}, 100, ${marks}, ${marks},
        ${passed ? 'PASS' : 'FAIL'}, ${published ? 'PUBLISHED' : 'PROVISIONAL'}, ${submitted},
        ${published ? submitted : null})
    `.execute(database.db);
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${org}, ${attemptId}, ${exam}, ${studentId}, ${category}, 1, 1, 'COMPLETED', true,
        100, ${marks}, ${marks}, ${passed ? 'PASS' : 'FAIL'},
        ${passed ? 'QUALIFIED' : 'NOT_QUALIFIED'}, 'Level 2')
    `.execute(database.db);
    const seen = options.questionIds ?? [];
    for (const [index, questionId] of seen.entries()) {
      await sql`
        insert into exam_attempt_questions
          (attempt_id, question_id, position, section_position, section_name, marks, negative_marks)
        values (${attemptId}, ${questionId}, ${index + 1}, 1, 'Numbers', 1, 0)
      `.execute(database.db);
      await sql`
        insert into student_question_exposures
          (organization_id, student_id, exam_id, attempt_id, question_id, section_name,
           exam_level_id, exposure_number, exposed_at)
        values (${org}, ${studentId}, ${exam}, ${attemptId}, ${questionId}, 'Numbers', ${level1}, 1,
          ${new Date(submitted.getTime() - (seen.length - index) * DAY)})
      `.execute(database.db);
    }
    return { examId: exam, attemptId, registrationId };
  }

  async function putRule(overrides: Record<string, unknown> = {}): Promise<Rule> {
    const response = await call('portal', 'PUT', `${ADMIN}/reattempt-rules`, {
      maxAttempts: 3,
      coolingPeriodDays: 0,
      minimumGapDays: 0,
      eligibilityCycleMode: 'NEXT_CYCLE',
      reattemptFee: 0,
      freeReattempt: true,
      questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
      reuseFallback: 'STRICT_EXCLUSION',
      limitedReuseCount: 0,
      autoEligibleAfterFail: true,
      ...overrides,
    });
    return data<Rule>(response);
  }

  // --- http -------------------------------------------------------------------------------------

  const call = (
    who: string | null,
    method: string,
    path: string,
    payload?: unknown,
    key?: string,
  ) =>
    app.inject({
      method,
      url: path,
      headers: {
        origin: ALLOWED_ORIGIN,
        ...(who ? { 'x-test-user': who } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
      },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const eligibility = async (who: string) =>
    data<Eligibility>(await call(who, 'GET', `${STUDENT}/reattempt-eligibility`));
  const cyclesOf = async (who: string) =>
    data<{ examId: string; eligible: boolean }[]>(
      await call(who, 'GET', `${STUDENT}/reattempt-cycles`),
    );
  const register = (who: string | null, examId: string, key?: string) =>
    call(who, 'POST', `${STUDENT}/reattempt/register`, { examId }, key);
  const createOrder = (who: string | null, examId: string) =>
    call(who, 'POST', `${STUDENT}/reattempt/create-order`, { examId });
  const detail = async (who: string, registrationId: string) =>
    data<Detail>(await call(who, 'GET', `${STUDENT}/reattempt/registration/${registrationId}`));
  const start = async (who: string, examId: string) => {
    await call(who, 'POST', `${EXAMS}/${examId}/consent`, { consentAccepted: true });
    return call(who, 'POST', `${EXAMS}/${examId}/start`, { consentConfirmed: true });
  };
  const history = async (who: string) =>
    data<HistoryItem[]>(await call(who, 'GET', `${STUDENT}/attempt-history`));

  /** Pays an order at the mock checkout and verifies it, as the browser does. */
  async function checkout(who: string, payment: Payment, outcome: 'captured' | 'failed') {
    const completed = await call(
      null,
      'POST',
      `/__dev/payments/orders/${payment.gatewayOrderId}/complete`,
      { outcome },
    );
    expect(completed.statusCode, completed.body).toBe(200);
    const done = completed.json<{ orderId: string; paymentId: string; signature: string }>();
    return call(who, 'POST', '/api/v1/payments/verify', {
      paymentId: payment.paymentId,
      gatewayOrderId: done.orderId,
      gatewayPaymentId: done.paymentId,
      signature: done.signature,
    });
  }

  const registrationRow = (registrationId: string) =>
    database.db
      .selectFrom('exam_registrations')
      .selectAll()
      .where('id', '=', registrationId)
      .executeTakeFirstOrThrow();
  const attemptsOf = (examId: string, studentId: string) =>
    database.db
      .selectFrom('exam_attempts')
      .selectAll()
      .where('exam_id', '=', examId)
      .where('student_id', '=', studentId)
      .execute();

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0', APP_ENV: 'local' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    const newCategory = async (name: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: org,
            code: `${name}-${run}`,
            name: `${name} ${run}`,
            min_age: 9,
            max_age: 12,
            min_grade: 4,
            max_grade: 6,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    category = await newCategory('Juniors');
    otherCategory = await newCategory('Seniors');
    const newLevel = async (code: string, order: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: org, code, name: code, sequence: order })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    level1 = await newLevel('Level 1', 1);
    level2 = await newLevel('Level-2', 2);

    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN));
    principals.set('schoolAdmin', await createUser(ROLES.SCHOOL_ADMIN));
    const built = await buildTestApp({
      env,
      dbSettings: true,
      databaseAudit: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- admin: rules and grants -----------------------------------------------------------------

  describe('admin rules', () => {
    it('needs the right role and a valid body', async () => {
      const get = (who: string | null) => call(who, 'GET', `${ADMIN}/reattempt-rules`);
      expect((await get(null)).statusCode).toBe(401);
      await student('plain');
      expect((await get('plain')).statusCode).toBe(403);
      expect((await get('schoolAdmin')).statusCode).toBe(403);
      expect((await get('orgAdmin')).statusCode).toBe(200);
      expect((await get('portal')).statusCode).toBe(200);

      const body = {
        maxAttempts: 3,
        coolingPeriodDays: 30,
        eligibilityCycleMode: 'NEXT_CYCLE',
        reattemptFee: 0,
        freeReattempt: true,
        questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
        reuseFallback: 'STRICT_EXCLUSION',
      };
      const put = (who: string | null, payload: unknown) =>
        call(who, 'PUT', `${ADMIN}/reattempt-rules`, payload);
      expect((await put(null, body)).statusCode).toBe(401);
      expect((await put('plain', body)).statusCode).toBe(403);
      expect((await put('orgAdmin', body)).statusCode).toBe(403);

      for (const bad of [
        { ...body, maxAttempts: 0 },
        { ...body, coolingPeriodDays: -1 },
        { ...body, freeReattempt: false, reattemptFee: -1 },
        { ...body, freeReattempt: true, reattemptFee: 50 },
        { ...body, reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 0 },
        { ...body, eligibilityCycleMode: 'SOMETIME' },
        { ...body, surprise: true },
      ]) {
        const response = await put('portal', bad);
        expect(response.statusCode, JSON.stringify(bad)).toBe(400);
        expect(errorOf(response).code).toBe('VALIDATION_FAILED');
      }
    });

    it('rejects an exam that is not a Level 1 exam of the organization', async () => {
      const level2Exam = await createExam({ levelId: level2 });
      const response = await call('portal', 'PUT', `${ADMIN}/reattempt-rules`, {
        examId: level2Exam,
        maxAttempts: 3,
        coolingPeriodDays: 30,
        eligibilityCycleMode: 'NEXT_CYCLE',
        reattemptFee: 0,
        freeReattempt: true,
        questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
        reuseFallback: 'STRICT_EXCLUSION',
      });
      expect([400, 404]).toContain(response.statusCode);
      const unknown = await call(
        'portal',
        'GET',
        `${ADMIN}/reattempt-rules?examId=${randomUUID()}`,
      );
      expect([400, 404]).toContain(unknown.statusCode);
    });

    it('versions the rule: defaults, a first version, a no-op repeat, a new version, the history and the audit', async () => {
      const before = data<Rule>(await call('portal', 'GET', `${ADMIN}/reattempt-rules`));
      expect(before).toMatchObject({
        source: 'DEFAULT',
        maxAttempts: 3,
        coolingPeriodDays: 30,
        minimumGapDays: 0,
        eligibilityCycleMode: 'NEXT_CYCLE',
        reattemptFee: 0,
        freeReattempt: true,
        questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
        reuseFallback: 'STRICT_EXCLUSION',
        autoEligibleAfterFail: true,
      });

      const first = await putRule({ coolingPeriodDays: 7 });
      expect(first).toMatchObject({
        version: 1,
        source: 'LEVEL',
        changed: true,
        coolingPeriodDays: 7,
      });
      const repeat = await putRule({ coolingPeriodDays: 7 });
      expect(repeat).toMatchObject({ version: 1, changed: false, ruleId: first.ruleId });
      const second = await putRule({ coolingPeriodDays: 14, maxAttempts: 4 });
      expect(second).toMatchObject({ version: 2, changed: true, maxAttempts: 4 });
      expect(second.ruleId).not.toBe(first.ruleId);

      const active = data<Rule>(await call('portal', 'GET', `${ADMIN}/reattempt-rules`));
      expect(active).toMatchObject({ version: 2, ruleId: second.ruleId });
      const all = data<Rule>(
        await call('orgAdmin', 'GET', `${ADMIN}/reattempt-rules?history=true`),
      );
      expect(all.history?.map((rule) => rule.version)).toEqual([2, 1]);

      const rows = await database.db
        .selectFrom('exam_reattempt_rules')
        .select(['version', 'effective_to'])
        .where('organization_id', '=', org)
        .orderBy('version')
        .execute();
      expect(rows.map((row) => row.version)).toEqual([1, 2]);
      expect(rows[0]?.effective_to).not.toBeNull();
      expect(rows[1]?.effective_to).toBeNull();
      expect(
        auditEvents.filter((event) => event.action === 'reattempt.rules.updated'),
      ).toHaveLength(2);
    });

    it('keeps an exam-specific rule next to the level default', async () => {
      const examId = await cycle();
      const specific = await putRule({ examId, maxAttempts: 2 });
      expect(specific).toMatchObject({ source: 'EXAM', examId, version: 1, maxAttempts: 2 });
      const level = data<Rule>(await call('portal', 'GET', `${ADMIN}/reattempt-rules`));
      expect(level.source).toBe('LEVEL');
      expect(level.examId).toBeNull();
      const forExam = data<Rule>(
        await call('portal', 'GET', `${ADMIN}/reattempt-rules?examId=${examId}`),
      );
      expect(forExam).toMatchObject({ source: 'EXAM', maxAttempts: 2 });
    });
  });

  describe('admin grants', () => {
    it('approves and withdraws a re-attempt, and audits both', async () => {
      await putRule({ autoEligibleAfterFail: false });
      const id = await student('granted');
      await finishedAttempt(id);
      await cycle();
      expect((await eligibility('granted')).reasonCode).toBe('ADMIN_APPROVAL_REQUIRED');

      const body = { studentId: id, reason: 'Medical leave during the first attempt' };
      const path = `${ADMIN}/reattempt-grants`;
      expect((await call(null, 'POST', path, body)).statusCode).toBe(401);
      expect((await call('plain', 'POST', path, body)).statusCode).toBe(403);
      expect((await call('orgAdmin', 'POST', path, body)).statusCode).toBe(403);
      expect((await call('portal', 'POST', path, { studentId: id })).statusCode).toBe(400);

      const created = data<{ grantId: string; revokedAt: string | null }>(
        await call('portal', 'POST', path, body),
        201,
      );
      expect(created.revokedAt).toBeNull();
      // A second approval is a no-op.
      expect(data<{ grantId: string }>(await call('portal', 'POST', path, body)).grantId).toBe(
        created.grantId,
      );
      expect((await eligibility('granted')).eligible).toBe(true);

      const revoked = data<{ revokedAt: string | null }>(
        await call('portal', 'DELETE', path, body),
      );
      expect(revoked.revokedAt).not.toBeNull();
      expect((await eligibility('granted')).reasonCode).toBe('ADMIN_APPROVAL_REQUIRED');
      expect((await call('portal', 'DELETE', path, body)).statusCode).toBe(404);
      expect(auditEvents.some((event) => event.action === 'reattempt.grant.created')).toBe(true);
      expect(auditEvents.some((event) => event.action === 'reattempt.grant.revoked')).toBe(true);
      await putRule();
    });
  });

  // --- eligibility ---------------------------------------------------------------------------------

  describe('eligibility', () => {
    it('needs a signed-in student', async () => {
      for (const path of ['reattempt-eligibility', 'reattempt-cycles', 'attempt-history']) {
        expect((await call(null, 'GET', `${STUDENT}/${path}`)).statusCode).toBe(401);
        expect((await call('portal', 'GET', `${STUDENT}/${path}`)).statusCode).toBe(403);
      }
      expect((await register(null, randomUUID())).statusCode).toBe(401);
      expect((await register('portal', randomUUID())).statusCode).toBe(403);
      expect((await createOrder('portal', randomUUID())).statusCode).toBe(403);
    });

    it('answers each reason code, in order', async () => {
      await putRule({ coolingPeriodDays: 0 });
      const open = await cycle();

      // 1. no finished attempt
      await student('fresh');
      expect(await eligibility('fresh')).toMatchObject({
        eligible: false,
        reasonCode: 'NO_PREVIOUS_ATTEMPT',
        previousAttempts: 0,
        lastAttempt: null,
      });
      expect(await cyclesOf('fresh')).toEqual([]);

      // 2. the result is not published
      const unpublished = await student('unpublished');
      await finishedAttempt(unpublished, { state: 'NOT_PUBLISHED' });
      expect((await eligibility('unpublished')).reasonCode).toBe('RESULT_NOT_PUBLISHED');

      // 3. already qualified
      const qualified = await student('qualified');
      await finishedAttempt(qualified, { state: 'QUALIFIED' });
      expect((await eligibility('qualified')).reasonCode).toBe('ALREADY_QUALIFIED');

      // 5. no attempts left
      await putRule({ maxAttempts: 1 });
      const spent = await student('spent');
      await finishedAttempt(spent);
      expect(await eligibility('spent')).toMatchObject({
        reasonCode: 'MAX_ATTEMPTS_REACHED',
        maxAttempts: 1,
        remainingAttempts: 0,
      });
      await putRule({ maxAttempts: 3 });

      // 7. cooling period: 10 days ago, 30 days required
      await putRule({ coolingPeriodDays: 30 });
      const cooling = await student('cooling');
      await finishedAttempt(cooling, { daysAgo: 10 });
      const waiting = await eligibility('cooling');
      const expectedDay = addDays(dayInZone(new Date(Date.now() - 10 * DAY), TIME_ZONE), 30);
      expect(waiting).toMatchObject({
        reasonCode: 'COOLING_PERIOD_NOT_COMPLETED',
        message: `You can register for the next exam after ${formatDay(expectedDay)}.`,
        coolingPeriod: { requiredDays: 30, eligibleFrom: expectedDay },
      });
      expect(waiting.coolingPeriod.completedDays).toBeGreaterThanOrEqual(9);
      expect(waiting.coolingPeriod.completedDays).toBeLessThanOrEqual(11);
      await putRule({ coolingPeriodDays: 0 });

      // 8. no upcoming cycle for the category
      const lonely = await student('lonely', otherCategory);
      await finishedAttempt(lonely);
      expect((await eligibility('lonely')).reasonCode).toBe('NO_ELIGIBLE_CYCLE');

      // eligible
      const ready = await student('ready');
      await finishedAttempt(ready);
      const ok = await eligibility('ready');
      expect(ok).toMatchObject({
        eligible: true,
        reasonCode: null,
        message: null,
        previousAttempts: 1,
        maxAttempts: 3,
        remainingAttempts: 2,
        lastAttempt: { attemptNumber: 1, result: 'NOT_QUALIFIED' },
        fee: { amount: 0, currency: 'INR', required: false, free: true },
        activeRegistration: null,
      });
      expect(ok.nextEligibleExam?.examId).toBe(open);
      expect((await cyclesOf('ready')).map((item) => item.examId)).toEqual([open]);
      expect(
        (await call('ready', 'GET', `${STUDENT}/reattempt-eligibility`)).headers['cache-control'],
      ).toMatch(/no-store/);
    });

    it('offers every upcoming cycle in ANY_UPCOMING_CYCLE mode, one in NEXT_CYCLE', async () => {
      await putRule({ eligibilityCycleMode: 'ANY_UPCOMING_CYCLE' });
      const first = await cycle();
      const second = await cycle();
      const id = await student('cycles');
      await finishedAttempt(id);
      const offered = (await cyclesOf('cycles')).map((item) => item.examId);
      expect(offered.slice(0, 2)).toEqual([second, first]);
      await putRule({ eligibilityCycleMode: 'NEXT_CYCLE' });
      expect((await cyclesOf('cycles')).map((item) => item.examId)).toEqual([second]);
    });

    it('reports the re-attempt of the improvement plan from the same eligibility', async () => {
      await putRule();
      const open = await cycle();
      const id = await student('plan');
      await finishedAttempt(id);
      const outlook = await new ReattemptEligibility({
        db: database.db,
        timeZone: TIME_ZONE,
      }).outlook(id);
      expect(outlook.possible).toBe(true);
      expect(outlook.nextExamId).toBe(open);
      expect(outlook.nextExamStartsAt).toEqual(expect.any(String));
      const none = await new ReattemptEligibility({
        db: database.db,
        timeZone: TIME_ZONE,
      }).outlook(idOf('qualified'));
      expect(none).toMatchObject({ possible: false, nextExamId: null, nextExamStartsAt: null });
    });
  });

  // --- registration --------------------------------------------------------------------------------

  describe('free registration', () => {
    it('registers at once, repeats safely, refuses a second active registration and hides it from others', async () => {
      await putRule();
      const target = await cycle();
      const other = await cycle();
      const id = await student('free');
      await finishedAttempt(id);
      const target2 = (await eligibility('free')).nextEligibleExam?.examId;
      expect(target2).toBe(other);

      const created = data<Registered>(await register('free', other, 'free-key-0001'), 201);
      expect(created).toMatchObject({
        attemptNumber: 2,
        examId: other,
        paymentRequired: false,
        status: 'REGISTERED',
        payment: null,
      });
      const row = await registrationRow(created.registrationId);
      expect(row).toMatchObject({
        status: 'CONFIRMED',
        registration_type: 'REATTEMPT',
        attempt_number: 2,
        exam_level_id: level1,
      });
      expect(row.reattempt_rule_id).not.toBeNull();
      expect(row.confirmed_at).not.toBeNull();

      // The same key, and the same exam without a key, return the registration.
      expect(data<Registered>(await register('free', other, 'free-key-0001')).registrationId).toBe(
        created.registrationId,
      );
      expect(data<Registered>(await register('free', other)).registrationId).toBe(
        created.registrationId,
      );
      const count = await database.db
        .selectFrom('exam_registrations')
        .select(sql<string>`count(*)`.as('n'))
        .where('student_id', '=', id)
        .where('registration_type', '=', 'REATTEMPT')
        .executeTakeFirstOrThrow();
      expect(Number(count.n)).toBe(1);

      // Another cycle while this one is waiting.
      const second = await register('free', target);
      expect(second.statusCode).toBe(409);
      expect(errorOf(second)).toMatchObject({
        code: 'REATTEMPT_NOT_ELIGIBLE',
        details: [{ issue: 'ACTIVE_REGISTRATION_EXISTS' }],
      });
      expect(await eligibility('free')).toMatchObject({
        eligible: false,
        reasonCode: 'ACTIVE_REGISTRATION_EXISTS',
        activeRegistration: { registrationId: created.registrationId, status: 'REGISTERED' },
      });

      expect(await detail('free', created.registrationId)).toMatchObject({
        registrationType: 'REATTEMPT',
        attemptNumber: 2,
        status: 'REGISTERED',
        paymentStatus: 'NOT_REQUIRED',
      });
      await student('stranger');
      const foreign = await call(
        'stranger',
        'GET',
        `${STUDENT}/reattempt/registration/${created.registrationId}`,
      );
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).code).toBe('REGISTRATION_NOT_FOUND');
      expect(
        (await call('free', 'GET', `${STUDENT}/reattempt/registration/${randomUUID()}`)).statusCode,
      ).toBe(404);

      const items = await history('free');
      expect(items.map((item) => [item.attemptNumber, item.status])).toEqual([
        [1, 'COMPLETED'],
        [2, 'REGISTERED'],
      ]);
      expect(items[0]).toMatchObject({ result: 'NOT_QUALIFIED', resultPublished: true });
      expect(items[1]).toMatchObject({ examId: other, result: null, resultPublished: false });
      expect(auditEvents.some((event) => event.action === 'reattempt.registration.created')).toBe(
        true,
      );
    });

    it('refuses a student who is not eligible, an unknown cycle and a body that is not valid', async () => {
      await putRule();
      await cycle();
      const noAttempt = await student('noattempt');
      const blocked = await register('noattempt', await cycle());
      expect(blocked.statusCode).toBe(409);
      expect(errorOf(blocked)).toMatchObject({
        code: 'REATTEMPT_NOT_ELIGIBLE',
        details: [{ issue: 'NO_PREVIOUS_ATTEMPT' }],
      });
      expect(
        await database.db
          .selectFrom('exam_registrations')
          .select('id')
          .where('student_id', '=', noAttempt)
          .execute(),
      ).toHaveLength(0);

      const id = await student('picky');
      await finishedAttempt(id);
      // A cycle of another category, a past exam and an unknown one are not eligible cycles.
      const foreignCycle = await createExam({ categoryId: otherCategory, startsInDays: 20 });
      const response = await register('picky', foreignCycle);
      expect([404, 409]).toContain(response.statusCode);
      expect((await register('picky', randomUUID())).statusCode).toBeGreaterThanOrEqual(404);
      expect((await call('picky', 'POST', `${STUDENT}/reattempt/register`, {})).statusCode).toBe(
        400,
      );
      expect(
        (await call('picky', 'POST', `${STUDENT}/reattempt/register`, { examId: 'nope' }))
          .statusCode,
      ).toBe(400);
      expect((await register('picky', await cycle(), 'short')).statusCode).toBe(400);
    });

    it('lets only one of two parallel registrations through when one attempt is left', async () => {
      await putRule({ maxAttempts: 2, eligibilityCycleMode: 'ANY_UPCOMING_CYCLE' });
      const a = await cycle();
      const b = await cycle();
      const id = await student('race');
      await finishedAttempt(id);
      const outcomes = await Promise.all([register('race', a), register('race', b)]);
      expect(outcomes.map((response) => response.statusCode).sort()).toEqual([201, 409]);
      const loser = outcomes.find((response) => response.statusCode === 409);
      expect(['ACTIVE_REGISTRATION_EXISTS', 'MAX_ATTEMPTS_REACHED']).toContain(
        errorOf(loser as InjectResponse).details?.[0]?.issue,
      );
      const rows = await database.db
        .selectFrom('exam_registrations')
        .select('attempt_number')
        .where('student_id', '=', id)
        .where('registration_type', '=', 'REATTEMPT')
        .execute();
      expect(rows).toEqual([{ attempt_number: 2 }]);
      await putRule();
    });

    it('creates one registration for two parallel calls to the same cycle', async () => {
      await putRule();
      const exam = await cycle();
      const id = await student('twin');
      await finishedAttempt(id);
      const [first, second] = await Promise.all([
        register('twin', exam, 'twin-key-0001'),
        register('twin', exam, 'twin-key-0002'),
      ]);
      expect([first.statusCode, second.statusCode].sort()).toEqual([200, 201]);
      expect(data<Registered>(first, first.statusCode).registrationId).toBe(
        data<Registered>(second, second.statusCode).registrationId,
      );
    });

    it('does not let a cancelled registration block a new one', async () => {
      await putRule();
      const exam = await cycle();
      const id = await student('cancelled');
      await finishedAttempt(id);
      const created = data<Registered>(await register('cancelled', exam), 201);
      await database.db
        .updateTable('exam_registrations')
        .set({ status: 'CANCELLED' })
        .where('id', '=', created.registrationId)
        .execute();
      expect(await detail('cancelled', created.registrationId)).toMatchObject({
        status: 'CANCELLED',
      });
      const again = await eligibility('cancelled');
      expect(again.eligible).toBe(true);
      expect(again.activeRegistration).toBeNull();
    });
  });

  describe('paid registration', () => {
    it('waits for the verified payment, retries after a failure and never takes the fee from the client', async () => {
      await putRule({ freeReattempt: false, reattemptFee: 250 });
      const exam = await cycle();
      const id = await student('paid');
      await finishedAttempt(id);
      expect((await eligibility('paid')).fee).toEqual({
        amount: 250,
        currency: 'INR',
        required: true,
        free: false,
      });

      const created = data<Registered>(await register('paid', exam), 201);
      expect(created).toMatchObject({ paymentRequired: true, status: 'PENDING_PAYMENT' });
      expect(created.payment).toMatchObject({ amount: 250, checkoutRequired: true });
      expect((await registrationRow(created.registrationId)).status).toBe('PENDING_PAYMENT');
      const payment = await database.db
        .selectFrom('payments')
        .selectAll()
        .where('id', '=', created.payment?.paymentId ?? '')
        .executeTakeFirstOrThrow();
      expect(payment).toMatchObject({
        purpose: 'EXAM_FEE',
        exam_registration_id: created.registrationId,
        student_id: id,
      });
      expect(Number(payment.amount)).toBe(250);

      // A repeat returns the same order; the registration is still not confirmed.
      const repeat = data<Registered>(await register('paid', exam));
      expect(repeat.payment?.paymentId).toBe(created.payment?.paymentId);
      expect(await detail('paid', created.registrationId)).toMatchObject({
        status: 'PENDING_PAYMENT',
        paymentStatus: 'PENDING',
        examAccess: false,
      });
      expect((await eligibility('paid')).activeRegistration).toMatchObject({
        status: 'PENDING_PAYMENT',
      });

      // A failed payment leaves the registration unpaid.
      const failedVerification = data<{ paymentStatus: string }>(
        await checkout('paid', created.payment as Payment, 'failed'),
      );
      expect(failedVerification.paymentStatus).toBe('FAILED');
      expect((await registrationRow(created.registrationId)).status).toBe('PENDING_PAYMENT');
      expect(await detail('paid', created.registrationId)).toMatchObject({
        status: 'PAYMENT_FAILED',
        paymentStatus: 'FAILED',
      });

      // The student retries: a new order, then the verified payment confirms the registration.
      const retry = data<Payment & { registrationId: string }>(
        await createOrder('paid', exam),
        201,
      );
      expect(retry.registrationId).toBe(created.registrationId);
      expect(retry.paymentId).not.toBe(created.payment?.paymentId);
      expect(data<Payment>(await createOrder('paid', exam)).paymentId).toBe(retry.paymentId);
      const verified = data<{ paymentStatus: string }>(await checkout('paid', retry, 'captured'));
      expect(verified.paymentStatus).toBe('SUCCESS');
      const confirmed = await registrationRow(created.registrationId);
      expect(confirmed.status).toBe('CONFIRMED');
      expect(confirmed.confirmed_at).not.toBeNull();
      expect(await detail('paid', created.registrationId)).toMatchObject({
        status: 'REGISTERED',
        paymentStatus: 'PAID',
      });
      expect(auditEvents.some((event) => event.action === 'reattempt.registration.confirmed')).toBe(
        true,
      );
      expect(
        auditEvents.some((event) => event.action === 'reattempt.registration.payment-failed'),
      ).toBe(true);

      // Verifying again changes nothing; there is nothing left to pay.
      await checkout('paid', retry, 'captured');
      expect((await registrationRow(created.registrationId)).status).toBe('CONFIRMED');
      const notPayable = await createOrder('paid', exam);
      expect(notPayable.statusCode).toBe(409);
      expect(errorOf(notPayable).code).toBe('REGISTRATION_NOT_PAYABLE');
      const paidRows = await database.db
        .selectFrom('payments')
        .select('status')
        .where('exam_registration_id', '=', created.registrationId)
        .execute();
      expect(paidRows.map((row) => row.status).sort()).toEqual(['FAILED', 'SUCCEEDED']);
      await putRule();
    });

    it('answers create-order with 404 without a registration and 409 for a free one', async () => {
      await putRule();
      const exam = await cycle();
      const id = await student('orders');
      await finishedAttempt(id);
      const none = await createOrder('orders', exam);
      expect(none.statusCode).toBe(404);
      expect(errorOf(none).code).toBe('REGISTRATION_NOT_FOUND');
      data<Registered>(await register('orders', exam), 201);
      expect((await createOrder('orders', exam)).statusCode).toBe(409);
      expect((await createOrder('stranger', exam)).statusCode).toBe(404);
    });

    it('confirms nothing from another student’s payment', async () => {
      await putRule({ freeReattempt: false, reattemptFee: 99 });
      const exam = await cycle();
      const id = await student('owner');
      await finishedAttempt(id);
      const created = data<Registered>(await register('owner', exam), 201);
      await student('thief');
      const response = await checkout('thief', created.payment as Payment, 'captured');
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect((await registrationRow(created.registrationId)).status).toBe('PENDING_PAYMENT');
      await putRule();
    });
  });

  // --- start: exposure and fresh questions ---------------------------------------------------------

  describe('the exam start', () => {
    /** A student with a failed first attempt who has seen `seen` and is registered for `exam`. */
    async function registered(name: string, seen: string[], exam: string): Promise<string> {
      const id = await student(name);
      await finishedAttempt(id, { questionIds: seen });
      data<Registered>(await register(name, exam), 201);
      await openNow(exam);
      return id;
    }
    const exposures = (attemptId: string) =>
      database.db
        .selectFrom('student_question_exposures')
        .select(['question_id', 'exposure_number', 'section_name'])
        .where('attempt_id', '=', attemptId)
        .execute();
    const paperOf = async (attemptId: string) =>
      (
        await database.db
          .selectFrom('exam_attempt_questions')
          .select('question_id')
          .where('attempt_id', '=', attemptId)
          .execute()
      ).map((row) => row.question_id);

    it('writes an exposure for every delivered question, answered or not, and never changes the earlier attempt', async () => {
      await putRule();
      const topic = `T-${run}-exposure`;
      const questions = await bank(topic, 8);
      const seen = questions.slice(0, 3);
      const exam = await cycle({ templateVersionId: await templateVersion(topic, 3) });
      const id = await registered('exposed', seen, exam);
      const before = await snapshotOfPrevious(id);

      const started = data<{ attemptId: string; attemptNumber: number }>(
        await start('exposed', exam),
        201,
      );
      expect(started.attemptNumber).toBe(1);
      const paper = await paperOf(started.attemptId);
      expect(paper).toHaveLength(3);
      // Nothing was answered, and every delivered question is an exposure of this attempt.
      const rows = await exposures(started.attemptId);
      expect(rows.map((row) => row.question_id).sort()).toEqual([...paper].sort());
      expect(rows.every((row) => row.exposure_number === 2)).toBe(true);
      expect(rows[0]?.section_name).toBe('Numbers');
      // The fresh paper has none of the questions seen before.
      expect(paper.filter((questionId) => seen.includes(questionId))).toEqual([]);

      const attempt = await database.db
        .selectFrom('exam_attempts')
        .select(['question_selection', 'registration_id'])
        .where('id', '=', started.attemptId)
        .executeTakeFirstOrThrow();
      expect(attempt.question_selection).toMatchObject({
        policy: 'EXCLUDE_PREVIOUSLY_SEEN',
        fallback: 'STRICT_EXCLUSION',
        excludedQuestionCount: 3,
        reusedQuestionIds: [],
        insufficient: false,
      });
      expect(await snapshotOfPrevious(id)).toEqual(before);

      // The history shows both attempts, the new one in progress and without a result.
      const items = await history('exposed');
      expect(items.map((item) => [item.attemptNumber, item.status])).toEqual([
        [1, 'COMPLETED'],
        [2, 'IN_PROGRESS'],
      ]);
      expect(items[1]).toMatchObject({ result: null, resultPublished: false });
    });

    /** Everything that belongs to the student's first attempt, to prove it is left alone. */
    async function snapshotOfPrevious(studentId: string) {
      const first = await database.db
        .selectFrom('exam_attempts')
        .select('id')
        .where('student_id', '=', studentId)
        .where('attempt_number', '=', 1)
        .orderBy('started_at')
        .executeTakeFirstOrThrow();
      const table = async (name: string, column: string) =>
        (
          await sql`select * from ${sql.table(name)} where ${sql.ref(column)} = ${first.id} order by 1, 2`.execute(
            database.db,
          )
        ).rows;
      return {
        attempt: await table('exam_attempts', 'id'),
        result: await table('results', 'attempt_id'),
        evaluation: await table('exam_evaluations', 'attempt_id'),
        questions: await table('exam_attempt_questions', 'attempt_id'),
        exposures: await table('student_question_exposures', 'attempt_id'),
      };
    }

    it('records exposures for a first attempt as well', async () => {
      const topic = `T-${run}-first`;
      await bank(topic, 3);
      const exam = await createExam({
        startsInDays: -0.01,
        templateVersionId: await templateVersion(topic, 3),
      });
      const id = await student('beginner');
      await sql`
        insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
        values (${org}, ${exam}, ${id}, 'CONFIRMED', now())
      `.execute(database.db);
      const started = data<{ attemptId: string }>(await start('beginner', exam), 201);
      const rows = await exposures(started.attemptId);
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.exposure_number === 1)).toBe(true);
      const attempt = await database.db
        .selectFrom('exam_attempts')
        .select('question_selection')
        .where('id', '=', started.attemptId)
        .executeTakeFirstOrThrow();
      expect(attempt.question_selection).toMatchObject({
        excludedQuestionCount: 0,
        insufficient: false,
      });
    });

    it('refuses a student who is not registered for the cycle', async () => {
      await putRule();
      const topic = `T-${run}-unregistered`;
      await bank(topic, 6);
      const exam = await cycle({ templateVersionId: await templateVersion(topic, 3) });
      const id = await student('walkin');
      await finishedAttempt(id);
      await openNow(exam);
      const response = await start('walkin', exam);
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(await attemptsOf(exam, id)).toHaveLength(0);
    });

    it('under strict exclusion, refuses when there are not enough new questions and creates nothing', async () => {
      await putRule();
      const topic = `T-${run}-strict`;
      const questions = await bank(topic, 5);
      const exam = await cycle({ templateVersionId: await templateVersion(topic, 3) });
      const id = await registered('strict', questions.slice(0, 3), exam);
      const response = await start('strict', exam);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response)).toMatchObject({
        code: 'INSUFFICIENT_NEW_QUESTIONS',
        message: 'There are not enough new questions available for this attempt.',
      });
      expect(await attemptsOf(exam, id)).toHaveLength(0);
      expect(auditEvents.some((event) => event.action === 'reattempt.selection.insufficient')).toBe(
        true,
      );
      // The student can start once the bank has enough new questions.
      await bank(topic, 1);
      expect((await start('strict', exam)).statusCode).toBe(201);
    });

    it('with ALLOW_REUSE, serves seen questions without any exclusion', async () => {
      await putRule({ questionReusePolicy: 'ALLOW_REUSE' });
      const topic = `T-${run}-allow`;
      const questions = await bank(topic, 3);
      const exam = await cycle({ templateVersionId: await templateVersion(topic, 3) });
      await registered('allowed', questions, exam);
      const started = data<{ attemptId: string }>(await start('allowed', exam), 201);
      expect((await paperOf(started.attemptId)).sort()).toEqual([...questions].sort());
      await putRule();
    });

    it('under limited reuse, fills the gap with the least recently seen questions, up to the limit', async () => {
      await putRule({ reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 2 });
      const topic = `T-${run}-limited`;
      // Seen oldest first; two new ones, so one seen question has to come back.
      const questions = await bank(topic, 5);
      const seen = questions.slice(0, 3);
      const exam = await cycle({ templateVersionId: await templateVersion(topic, 3) });
      const id = await registered('limited', seen, exam);
      const started = data<{ attemptId: string }>(await start('limited', exam), 201);
      const paper = await paperOf(started.attemptId);
      expect(paper).toHaveLength(3);
      expect(paper).toEqual(expect.arrayContaining(questions.slice(3)));
      const repeated = paper.filter((questionId) => seen.includes(questionId));
      expect(repeated).toEqual([seen[0]]);
      const attempt = await database.db
        .selectFrom('exam_attempts')
        .select('question_selection')
        .where('id', '=', started.attemptId)
        .executeTakeFirstOrThrow();
      expect(attempt.question_selection).toMatchObject({
        fallback: 'ALLOW_LIMITED_REUSE',
        reusedQuestionIds: [seen[0]],
        insufficient: false,
      });
      expect((await exposures(started.attemptId)).map((row) => row.exposure_number)).toEqual([
        2, 2, 2,
      ]);
      expect(id).toBeTruthy();

      // More repeats than the limit (three needed, two allowed) is refused.
      const tight = `T-${run}-limited-tight`;
      const tightQuestions = await bank(tight, 3);
      const exam2 = await cycle({ templateVersionId: await templateVersion(tight, 3) });
      await registered('limited2', tightQuestions, exam2);
      const refused = await start('limited2', exam2);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).code).toBe('INSUFFICIENT_NEW_QUESTIONS');
      await putRule();
    });

    it('applies the same rules to a fixed paper that everybody gets', async () => {
      await putRule();
      const topic = `T-${run}-fixed`;
      const questions = await bank(topic, 6);
      // Strict: a paper with questions the student saw is refused; a fresh paper is served.
      const mixed = await cycle({ fixed: [questions[0] ?? '', questions[3] ?? ''] });
      const id = await registered('fixed', questions.slice(0, 2), mixed);
      const refused = await start('fixed', mixed);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).code).toBe('INSUFFICIENT_NEW_QUESTIONS');
      expect(await attemptsOf(mixed, id)).toHaveLength(0);

      await putRule({ reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 1 });
      const started = data<{ attemptId: string }>(await start('fixed', mixed), 201);
      const attempt = await database.db
        .selectFrom('exam_attempts')
        .select('question_selection')
        .where('id', '=', started.attemptId)
        .executeTakeFirstOrThrow();
      expect(attempt.question_selection).toMatchObject({ reusedQuestionIds: [questions[0]] });
      expect(await exposures(started.attemptId)).toHaveLength(2);
      await putRule();
    });

    it('serves a student who has seen none of a fixed paper', async () => {
      await putRule();
      const topic = `T-${run}-fixed-fresh`;
      const questions = await bank(topic, 4);
      const exam = await cycle({ fixed: questions.slice(2) });
      await registered('fixedfresh', questions.slice(0, 2), exam);
      const started = data<{ attemptId: string }>(await start('fixedfresh', exam), 201);
      expect((await paperOf(started.attemptId)).sort()).toEqual(questions.slice(2).sort());
    });
  });
});
