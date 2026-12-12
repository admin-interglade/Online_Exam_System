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
 * Exam start eligibility (ADR 0022) against PostgreSQL: every check, consent, the start flow,
 * re-attempts, resuming, deadlines and concurrency. Set TEST_DATABASE_URL to enable. Users are
 * injected with an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const BASE = '/api/v1/student/exams';

interface Check {
  passed: boolean;
  code: string | null;
  message: string;
}
type CheckKey =
  | 'registrationFee'
  | 'registration'
  | 'category'
  | 'levelProgression'
  | 'schedule'
  | 'consent'
  | 'previousAttempt';
interface Eligibility {
  eligible: boolean;
  examId: string;
  examName: string;
  level: string;
  levelName: string;
  mode: string;
  consentVersion: string;
  serverTime: string;
  attempt: {
    number: number;
    used: number;
    max: number;
    existing: { attemptId: string; status: string; startedAt: string; expiresAt: string } | null;
  };
  checks: Record<CheckKey, Check>;
}
interface Started {
  attemptId: string;
  examId: string;
  level: string;
  status: string;
  startedAt: string;
  expiresAt: string;
  attemptNumber: number;
  resumed: boolean;
}
interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: { field?: string; issue: string }[];
  };
}

describe.skipIf(!url)('exam start eligibility (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome?: string }[];
  let sequence = 0;
  let category: string;
  let otherCategory: string;
  let foreignCategory: string;
  const levels: Record<1 | 2 | 3, string> = { 1: '', 2: '', 3: '' };
  let foreignLevel: string;
  let poolQuestions: string[] = [];

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(
    role: Role,
    organizationId: string,
    categoryId: string | null = null,
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `ea.${run}.${n}@example.com`,
        mobile: `+918${run}${n}`,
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
          organization_id: organizationId,
          school_id: null,
          school_name_other: 'Test School',
          full_name: `Student ${n}`,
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
      // Like a real session: a student carries no tenant scope.
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  /** A student of the main category, signed in under `name`. */
  async function student(name: string, categoryId: string | null = category): Promise<string> {
    principals.set(name, await createUser(ROLES.STUDENT, orgA, categoryId));
    return principals.get(name)?.userId ?? '';
  }

  interface ExamOptions {
    level?: 1 | 2 | 3;
    status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'CLOSED';
    startsInMinutes?: number;
    endsInMinutes?: number;
    durationMinutes?: number;
    maxAttempts?: number;
    fee?: number;
    categoryId?: string;
    organizationId?: string;
    proctoring?: boolean;
    templateVersionId?: string;
    passMarks?: number;
    /** Skip the fixed questions every exam gets (an exam without any cannot start). */
    noQuestions?: boolean;
  }
  async function createExam(options: ExamOptions = {}): Promise<string> {
    sequence += 1;
    const status = options.status ?? 'PUBLISHED';
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: options.organizationId ?? orgA,
        category_id: options.categoryId ?? category,
        exam_level_id: options.organizationId === orgB ? foreignLevel : levels[options.level ?? 1],
        code: `EA-${run}-${String(sequence)}`,
        title: `Exam ${String(sequence)}`,
        status,
        starts_at: new Date(Date.now() + (options.startsInMinutes ?? -30) * MINUTE),
        ends_at: new Date(Date.now() + (options.endsInMinutes ?? 120) * MINUTE),
        duration_minutes: options.durationMinutes ?? 45,
        total_marks: 100,
        max_attempts: options.maxAttempts ?? 1,
        fee_amount: options.fee ?? 0,
        published_at: status === 'DRAFT' ? null : new Date(),
        cancelled_at: status === 'CANCELLED' ? new Date() : null,
        proctoring_enabled: options.proctoring ?? false,
        template_version_id: options.templateVersionId ?? null,
        pass_marks: options.passMarks ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (!options.noQuestions && options.organizationId !== orgB) {
      await attachExamQuestions(
        database.db,
        row.id,
        poolQuestions.map((id) => ({ id })),
      );
    }
    return row.id;
  }

  async function pay(
    studentId: string,
    status:
      | 'CREATED'
      | 'PENDING'
      | 'SUCCEEDED'
      | 'FAILED'
      | 'CANCELLED'
      | 'PARTIALLY_REFUNDED'
      | 'REFUNDED',
    options: {
      purpose?: 'REGISTRATION_FEE' | 'EXAM_FEE';
      registrationId?: string;
      paidAt?: Date;
    } = {},
  ): Promise<void> {
    await database.db
      .insertInto('payments')
      .values({
        organization_id: orgA,
        school_id: null,
        student_id: studentId,
        purpose: options.purpose ?? 'REGISTRATION_FEE',
        exam_registration_id: options.registrationId ?? null,
        amount: '100.00',
        status,
        provider: 'mock',
        idempotency_key: `ea-${randomUUID()}`,
        paid_at:
          status === 'SUCCEEDED' || status === 'PARTIALLY_REFUNDED' || status === 'REFUNDED'
            ? (options.paidAt ?? new Date())
            : null,
      })
      .execute();
  }

  async function register(
    studentId: string,
    examId: string,
    status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' = 'CONFIRMED',
    slotId: string | null = null,
  ): Promise<string> {
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations
        (organization_id, exam_id, student_id, status, confirmed_at, slot_id)
      values (${orgA}, ${examId}, ${studentId}, ${status},
        ${status === 'CONFIRMED' ? new Date() : null}, ${slotId})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function slot(
    examId: string,
    startsInMinutes: number,
    endsInMinutes: number,
    status: 'OPEN' | 'CANCELLED' = 'OPEN',
  ): Promise<string> {
    const row = await database.db
      .insertInto('exam_slots')
      .values({
        organization_id: orgA,
        exam_id: examId,
        starts_at: new Date(Date.now() + startsInMinutes * MINUTE),
        ends_at: new Date(Date.now() + endsInMinutes * MINUTE),
        capacity: 50,
        status,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function addAttempt(
    examId: string,
    studentId: string,
    registrationId: string,
    attemptNumber: number,
    status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | 'ABANDONED' | 'DISQUALIFIED',
    times: { startedMinutesAgo: number; expiresInMinutes: number; submittedMinutesAgo?: number } = {
      startedMinutesAgo: 90,
      expiresInMinutes: -45,
      submittedMinutesAgo: 50,
    },
  ): Promise<string> {
    const submitted = status === 'SUBMITTED' || status === 'AUTO_SUBMITTED';
    const { rows } = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${orgA}, ${examId}, ${studentId}, ${registrationId}, ${attemptNumber}, ${status},
        ${new Date(Date.now() - times.startedMinutesAgo * MINUTE)},
        ${new Date(Date.now() + times.expiresInMinutes * MINUTE)},
        ${submitted ? new Date(Date.now() - (times.submittedMinutesAgo ?? 50) * MINUTE) : null})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  /** A result of the student for a fresh exam of `level`, as the prerequisite of a higher level. */
  async function result(
    studentId: string,
    level: 1 | 2,
    outcome: 'PASS' | 'FAIL' | 'DISQUALIFIED',
    status: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD',
    computedMinutesAgo = 10,
  ): Promise<void> {
    const examId = await createExam({
      level,
      status: 'CLOSED',
      startsInMinutes: -600,
      endsInMinutes: -500,
    });
    const registrationId = await register(studentId, examId);
    const attemptId = await addAttempt(examId, studentId, registrationId, 1, 'SUBMITTED');
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${orgA}, ${examId}, ${studentId}, ${attemptId}, 100, ${outcome === 'PASS' ? 80 : 20},
        ${outcome === 'PASS' ? 80 : 20}, ${outcome}, ${status},
        ${new Date(Date.now() - computedMinutesAgo * MINUTE)},
        ${status === 'PUBLISHED' ? new Date() : null})
    `.execute(database.db);
    // A published pass is the stored qualification that opens the next level (what the
    // evaluation engine writes); the eligibility itself is created by the level-eligibility service.
    if (outcome === 'PASS' && status === 'PUBLISHED') {
      await sql`
        insert into exam_evaluations
          (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
           evaluation_version, status, is_active, maximum_marks, score, percentage, result,
           qualification_status, next_level_code)
        values (${orgA}, ${attemptId}, ${examId}, ${studentId}, ${category}, 1, 1, 'COMPLETED', true,
                100, 80, 80, 'PASS', 'QUALIFIED', ${`LEVEL_${String(level + 1)}`})
      `.execute(database.db);
    }
  }

  /** A student who passes every check for `examId` except the consent (recorded separately). */
  async function readyStudent(name: string, examId: string): Promise<string> {
    const id = await student(name);
    await pay(id, 'SUCCEEDED');
    await register(id, examId);
    return id;
  }

  // --- http -----------------------------------------------------------------------------------

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  const get = (who: string | null, examId: string) =>
    call(who, 'GET', `${BASE}/${examId}/eligibility`);
  const consent = (who: string | null, examId: string, body: unknown = { consentAccepted: true }) =>
    call(who, 'POST', `${BASE}/${examId}/consent`, body);
  const start = (who: string | null, examId: string, body: unknown = { consentConfirmed: true }) =>
    call(who, 'POST', `${BASE}/${examId}/start`, body);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const eligibility = async (who: string, examId: string) =>
    data<Eligibility>(await get(who, examId));
  const attemptsOf = async (examId: string, studentId: string) =>
    database.db
      .selectFrom('exam_attempts')
      .select([
        'id',
        'status',
        'attempt_number',
        'started_at',
        'expires_at',
        'ip',
        'registration_id',
      ])
      .where('exam_id', '=', examId)
      .where('student_id', '=', studentId)
      .orderBy('attempt_number')
      .execute();
  const failed = (result: Eligibility) =>
    (Object.entries(result.checks) as [CheckKey, Check][])
      .filter(([, check]) => !check.passed)
      .map(([key]) => key);

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const newCategory = async (organizationId: string, name: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: organizationId,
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
    category = await newCategory(orgA, 'Juniors');
    otherCategory = await newCategory(orgA, 'Seniors');
    foreignCategory = await newCategory(orgB, 'Foreign');
    const newLevel = async (organizationId: string, code: string, name: string, order: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: organizationId, code, name, sequence: order })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    levels[1] = await newLevel(orgA, `Level 1`, 'Level 1', 1);
    levels[2] = await newLevel(orgA, `Level-2`, 'Level 2', 2);
    levels[3] = await newLevel(orgA, `level_3`, 'Level 3', 3);
    foreignLevel = await newLevel(orgB, 'Level 1', 'Level 1', 1);

    poolQuestions = (
      await Promise.all(
        [1, 2].map(() =>
          createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category }),
        ),
      )
    ).map((question) => question.id);

    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('schoolAdmin', await createUser(ROLES.SCHOOL_ADMIN, orgA));

    const built = await buildTestApp({
      env,
      dbSettings: true,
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

  // --- access and visibility -----------------------------------------------------------------

  it('needs a signed-in student', async () => {
    const examId = await createExam();
    for (const request of [get, consent, start]) {
      expect((await request(null, examId)).statusCode).toBe(401);
      expect((await request('portal', examId)).statusCode).toBe(403);
      expect((await request('schoolAdmin', examId)).statusCode).toBe(403);
    }
  });

  it('answers 404 for an unknown exam, a draft and another organization’s exam', async () => {
    await student('lost');
    const draft = await createExam({ status: 'DRAFT' });
    const foreign = await createExam({ organizationId: orgB, categoryId: foreignCategory });
    for (const examId of [randomUUID(), draft, foreign]) {
      expect((await get('lost', examId)).statusCode).toBe(404);
      expect((await consent('lost', examId)).statusCode).toBe(404);
      expect((await start('lost', examId)).statusCode).toBe(404);
    }
    expect((await get('lost', 'not-a-uuid')).statusCode).toBe(400);
  });

  // --- the whole picture ----------------------------------------------------------------------

  it('shows every check passing for a ready student, with the contract shape', async () => {
    const examId = await createExam();
    await readyStudent('ready', examId);
    expect(
      (await call('ready', 'GET', `${BASE}/${examId}/eligibility`)).headers['cache-control'],
    ).toMatch(/no-store/);
    // Without the consent only that check fails.
    const before = await eligibility('ready', examId);
    expect(before.eligible).toBe(false);
    expect(failed(before)).toEqual(['consent']);
    expect(before.checks.consent).toEqual({
      passed: false,
      code: 'CONSENT_MISSING',
      message: 'Please review and accept the exam consent before starting.',
    });

    data(await consent('ready', examId));
    const ok = await eligibility('ready', examId);
    expect(ok).toMatchObject({
      eligible: true,
      examId,
      level: 'LEVEL_1',
      levelName: 'Level 1',
      mode: 'ONLINE',
      consentVersion: '1.0',
      attempt: { number: 1, used: 0, max: 1, existing: null },
    });
    expect(new Date(ok.serverTime).getTime()).toBeLessThan(Date.now() + 5_000);
    expect(ok.checks).toEqual({
      registrationFee: { passed: true, code: null, message: 'Registration fee is paid.' },
      registration: { passed: true, code: null, message: 'You are registered for this exam.' },
      examFee: { passed: true, code: null, message: 'No exam fee is due.' },
      category: { passed: true, code: null, message: 'Student category matches the exam.' },
      levelProgression: {
        passed: true,
        code: null,
        message: 'Student is eligible for this exam level.',
      },
      schedule: {
        passed: true,
        code: null,
        message: 'Exam is currently within the scheduled window.',
      },
      consent: { passed: true, code: null, message: 'Exam consent has been recorded.' },
      previousAttempt: { passed: true, code: null, message: 'No completed attempt exists.' },
    });
  });

  // --- registration fee ------------------------------------------------------------------------

  it('counts only a verified successful registration fee payment', async () => {
    const examId = await createExam();
    // An account that is merely ACTIVE, with no payment, is not paid.
    const none = await student('feeNone');
    await register(none, examId);
    const unpaid = await eligibility('feeNone', examId);
    expect(unpaid.checks.registrationFee).toEqual({
      passed: false,
      code: 'FEE_UNPAID',
      message: 'Registration fee payment is required before starting this exam.',
    });

    for (const status of ['CREATED', 'PENDING', 'FAILED', 'CANCELLED', 'REFUNDED'] as const) {
      const id = await student(`fee${status}`);
      await register(id, examId);
      await pay(id, status);
      expect(
        (await eligibility(`fee${status}`, examId)).checks.registrationFee.passed,
        status,
      ).toBe(false);
    }
    for (const status of ['SUCCEEDED', 'PARTIALLY_REFUNDED'] as const) {
      const id = await student(`fee${status}`);
      await register(id, examId);
      await pay(id, status);
      expect(
        (await eligibility(`fee${status}`, examId)).checks.registrationFee.passed,
        status,
      ).toBe(true);
    }
    // An exam fee is not the registration fee.
    const examFeeOnly = await student('feeExam');
    const registrationId = await register(examFeeOnly, examId);
    await pay(examFeeOnly, 'SUCCEEDED', { purpose: 'EXAM_FEE', registrationId });
    expect((await eligibility('feeExam', examId)).checks.registrationFee.passed).toBe(false);
  });

  // --- registration for the exam ---------------------------------------------------------------

  it('needs a confirmed registration for the exam', async () => {
    const examId = await createExam();
    const id = await student('reg');
    await pay(id, 'SUCCEEDED');
    expect((await eligibility('reg', examId)).checks.registration).toEqual({
      passed: false,
      code: 'NOT_REGISTERED',
      message: 'You are not registered for this exam.',
    });
    const registrationId = await register(id, examId, 'PENDING_PAYMENT');
    expect((await eligibility('reg', examId)).checks.registration).toMatchObject({
      code: 'REGISTRATION_PENDING',
      message: 'Your exam registration is not confirmed yet.',
    });
    await sql`update exam_registrations set status = 'CANCELLED' where id = ${registrationId}`.execute(
      database.db,
    );
    expect((await eligibility('reg', examId)).checks.registration).toMatchObject({
      code: 'REGISTRATION_CANCELLED',
      message: 'Your exam registration was cancelled.',
    });
    await sql`
      update exam_registrations set status = 'CONFIRMED', confirmed_at = now(), cancelled_at = null
      where id = ${registrationId}
    `.execute(database.db);
    expect((await eligibility('reg', examId)).checks.registration.passed).toBe(true);
  });

  // --- category --------------------------------------------------------------------------------

  it('needs the student’s category to match the exam’s', async () => {
    const examId = await createExam();
    const other = await student('catOther', otherCategory);
    await pay(other, 'SUCCEEDED');
    await register(other, examId);
    expect((await eligibility('catOther', examId)).checks.category).toEqual({
      passed: false,
      code: 'CATEGORY_MISMATCH',
      message: 'You are not eligible for this exam category.',
    });
    // A student whose category is still being reviewed has none.
    await student('catNone', null);
    expect((await eligibility('catNone', examId)).checks.category.passed).toBe(false);
    // Consent is refused for another category (the exam is not theirs).
    const refused = await consent('catOther', examId);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).code).toBe('NOT_ELIGIBLE');
    expect(errorOf(refused).message).toBe('You are not eligible for this exam category.');
  });

  // --- level progression -----------------------------------------------------------------------

  it('lets Level 1 through and asks for Level 1 before Level 2', async () => {
    const level2 = await createExam({ level: 2 });
    const id = await readyStudent('lvl2', level2);

    expect((await eligibility('lvl2', level2)).checks.levelProgression).toEqual({
      passed: false,
      code: 'LEVEL_NOT_QUALIFIED',
      message: 'You must qualify Level 1 before starting Level 2.',
    });
    // Not finalized yet: the evaluation is not complete.
    await result(id, 1, 'PASS', 'PROVISIONAL');
    expect((await eligibility('lvl2', level2)).checks.levelProgression).toMatchObject({
      code: 'LEVEL_RESULT_PENDING',
      message: 'Your Level 1 result has not been finalised yet.',
    });
    // Finalized but failed.
    await result(id, 1, 'FAIL', 'PUBLISHED', 5);
    expect((await eligibility('lvl2', level2)).checks.levelProgression.code).toBe(
      'LEVEL_NOT_QUALIFIED',
    );
    // Another student's pass does not count.
    const friend = await student('lvl2Friend');
    await result(friend, 1, 'PASS', 'PUBLISHED');
    expect((await eligibility('lvl2', level2)).checks.levelProgression.passed).toBe(false);
    // The latest finalized result decides: a newer pass qualifies.
    await result(id, 1, 'PASS', 'PUBLISHED', 1);
    const qualified = await eligibility('lvl2', level2);
    expect(qualified.checks.levelProgression.passed).toBe(true);
    expect(qualified).toMatchObject({ level: 'LEVEL_2', mode: 'ONLINE' });
  });

  it('asks for Level 2 before Level 3 and never starts Level 3 online', async () => {
    const level3 = await createExam({ level: 3 });
    const id = await readyStudent('lvl3', level3);
    data(await consent('lvl3', level3));

    const without = await eligibility('lvl3', level3);
    expect(without.checks.levelProgression).toEqual({
      passed: false,
      code: 'LEVEL_NOT_QUALIFIED',
      message: 'You must qualify Level 2 before appearing for Level 3.',
    });
    expect(without.mode).toBe('IN_PERSON');

    await result(id, 2, 'PASS', 'PUBLISHED');
    const qualified = await eligibility('lvl3', level3);
    expect(qualified).toMatchObject({ level: 'LEVEL_3', mode: 'IN_PERSON', eligible: false });
    expect(qualified.checks.levelProgression).toEqual({
      passed: false,
      code: 'IN_PERSON_EXAM',
      message: 'Level 3 is an in-person exam and cannot be started online.',
    });
    // The engine refuses it however the request is made.
    const refused = await start('lvl3', level3);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).details?.map((item) => item.field)).toEqual(['LEVEL_PROGRESSION']);
    expect(await attemptsOf(level3, id)).toHaveLength(0);
  });

  // --- schedule and slot -----------------------------------------------------------------------

  it('is open only inside the window, for a published exam', async () => {
    const early = await createExam({ startsInMinutes: 10, endsInMinutes: 70 });
    const late = await createExam({ startsInMinutes: -70, endsInMinutes: -10 });
    const cancelled = await createExam({ status: 'CANCELLED' });
    const closed = await createExam({ status: 'CLOSED' });
    await student('sched');
    const id = principals.get('sched')?.userId ?? '';
    await pay(id, 'SUCCEEDED');
    for (const examId of [early, late, cancelled, closed]) await register(id, examId);

    expect((await eligibility('sched', early)).checks.schedule).toEqual({
      passed: false,
      code: 'BEFORE_WINDOW',
      message: 'This exam has not started yet. Please start the exam during the scheduled time.',
    });
    expect((await eligibility('sched', late)).checks.schedule).toEqual({
      passed: false,
      code: 'AFTER_WINDOW',
      message: 'The exam window has closed.',
    });
    expect((await eligibility('sched', cancelled)).checks.schedule).toMatchObject({
      code: 'EXAM_CANCELLED',
      message: 'This exam has been cancelled.',
    });
    expect((await eligibility('sched', closed)).checks.schedule).toMatchObject({
      code: 'EXAM_NOT_OPEN',
      message: 'This exam is not open for attempts.',
    });
  });

  it('needs the student’s own slot when the exam has slots', async () => {
    const examId = await createExam();
    const insideSlot = await slot(examId, -10, 60);
    const futureSlot = await slot(examId, 30, 90);
    const pastSlot = await slot(examId, -90, -30);
    const cancelledSlot = await slot(examId, -10, 60, 'CANCELLED');
    const wrong = {
      passed: false,
      code: 'WRONG_SLOT',
      message: 'You are not scheduled for the current exam slot.',
    };

    const cases: [string, string | null, boolean][] = [
      ['slotNone', null, false],
      ['slotFuture', futureSlot, false],
      ['slotPast', pastSlot, false],
      ['slotCancelled', cancelledSlot, false],
      ['slotOwn', insideSlot, true],
    ];
    for (const [name, slotId, ok] of cases) {
      const id = await student(name);
      await pay(id, 'SUCCEEDED');
      await register(id, examId, 'CONFIRMED', slotId);
      const schedule = (await eligibility(name, examId)).checks.schedule;
      if (ok) {
        expect(schedule).toMatchObject({
          passed: true,
          message: 'Exam is currently within your scheduled slot.',
        });
      } else {
        expect(schedule, name).toEqual(wrong);
      }
    }
  });

  // --- consent ---------------------------------------------------------------------------------

  it('records consent once, with the server’s time and the request address', async () => {
    const examId = await createExam();
    const id = await readyStudent('consenting', examId);
    for (const body of [
      { consentAccepted: false },
      {},
      { consentAccepted: 'yes' },
      { consentAccepted: true, acceptedAt: '2020-01-01T00:00:00Z' },
    ]) {
      const refused = await consent('consenting', examId, body);
      expect(refused.statusCode, JSON.stringify(body)).toBe(400);
      expect(errorOf(refused).code).toBe('VALIDATION_FAILED');
    }
    expect(
      await database.db
        .selectFrom('exam_consents')
        .select('id')
        .where('student_id', '=', id)
        .execute(),
    ).toHaveLength(0);

    const first = data<{ consentRecorded: boolean; consentVersion: string; acceptedAt: string }>(
      await consent('consenting', examId),
    );
    expect(first).toMatchObject({ consentRecorded: true, consentVersion: '1.0' });
    expect(Math.abs(new Date(first.acceptedAt).getTime() - Date.now())).toBeLessThan(30_000);

    // Idempotent: the same record comes back and nothing is written twice.
    const second = data<{ acceptedAt: string }>(await consent('consenting', examId));
    expect(second.acceptedAt).toBe(first.acceptedAt);
    const rows = await database.db
      .selectFrom('exam_consents')
      .select(['student_id', 'exam_id', 'consent_version', 'ip', 'organization_id'])
      .where('student_id', '=', id)
      .execute();
    expect(rows).toEqual([
      {
        student_id: id,
        exam_id: examId,
        consent_version: '1.0',
        ip: expect.any(String) as string,
        organization_id: orgA,
      },
    ]);
    expect(auditEvents.some((event) => event.action === 'exam-attempts.consent.recorded')).toBe(
      true,
    );
  });

  it('refuses to start without the stored consent, whatever the request says', async () => {
    const examId = await createExam();
    const id = await readyStudent('noConsent', examId);
    const refused = await start('noConsent', examId, { consentConfirmed: true });
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused)).toMatchObject({
      code: 'EXAM_NOT_ELIGIBLE',
      message: 'Student is not eligible to start this exam.',
      details: [
        { field: 'CONSENT', issue: 'Please review and accept the exam consent before starting.' },
      ],
    });
    expect(await attemptsOf(examId, id)).toHaveLength(0);
    // The flag alone is not a valid body unless it is true.
    for (const body of [
      { consentConfirmed: false },
      {},
      { consentConfirmed: 'true' },
      { extra: 1 },
    ]) {
      expect((await start('noConsent', examId, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  // --- starting --------------------------------------------------------------------------------

  it('creates an attempt with server-controlled times and resumes it on a repeat', async () => {
    const examId = await createExam({ durationMinutes: 45 });
    const id = await readyStudent('starter', examId);
    data(await consent('starter', examId));

    const before = Date.now();
    const created = data<Started>(await start('starter', examId), 201);
    expect(created).toMatchObject({
      examId,
      level: 'LEVEL_1',
      status: 'IN_PROGRESS',
      attemptNumber: 1,
      resumed: false,
    });
    const startedAt = new Date(created.startedAt).getTime();
    expect(startedAt).toBeGreaterThanOrEqual(before - 5_000);
    expect(startedAt).toBeLessThanOrEqual(Date.now() + 5_000);
    // started + the exam's 45 minutes (the window is far longer).
    expect(new Date(created.expiresAt).getTime() - startedAt).toBe(45 * MINUTE);
    expect(created.startedAt).toMatch(/Z$/);

    const [row] = await attemptsOf(examId, id);
    expect(row).toMatchObject({ id: created.attemptId, status: 'IN_PROGRESS', attempt_number: 1 });
    expect(row?.ip).toEqual(expect.any(String));
    expect(row?.registration_id).toEqual(expect.any(String));
    expect(auditEvents.some((event) => event.action === 'exam-attempts.started')).toBe(true);

    // The page shows the running attempt, and a second start returns it without a duplicate.
    const view = await eligibility('starter', examId);
    expect(view.eligible).toBe(true);
    expect(view.checks.previousAttempt.message).toBe(
      'You have an attempt in progress. You can resume it.',
    );
    expect(view.attempt).toMatchObject({
      number: 1,
      used: 0,
      existing: { attemptId: created.attemptId, status: 'IN_PROGRESS' },
    });
    const again = data<Started>(await start('starter', examId), 200);
    expect(again).toMatchObject({ attemptId: created.attemptId, resumed: true });
    expect(await attemptsOf(examId, id)).toHaveLength(1);
  });

  it('stores the device fingerprint, ip and the concurrent-session policy on the attempt', async () => {
    const fingerprint = 'ab'.repeat(32);
    const startWith = (who: string, examId: string, headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: `${BASE}/${examId}/start`,
        headers: { origin: ALLOWED_ORIGIN, 'x-test-user': who, ...headers },
        payload: { consentConfirmed: true },
      });
    const stored = (attemptId: string) =>
      database.db
        .selectFrom('exam_attempts')
        .select(['device_fingerprint', 'concurrent_session_policy', 'ip', 'user_agent'])
        .where('id', '=', attemptId)
        .executeTakeFirstOrThrow();

    // Default policy BLOCK_NEW; the fingerprint is stored lower-cased, a malformed one is ignored.
    const first = await createExam({ durationMinutes: 45 });
    await readyStudent('fpOne', first);
    data(await consent('fpOne', first));
    const created = data<Started>(
      await startWith('fpOne', first, {
        'x-device-fingerprint': fingerprint.toUpperCase(),
        'user-agent': 'Vitest Browser',
      }),
      201,
    );
    expect(await stored(created.attemptId)).toMatchObject({
      device_fingerprint: fingerprint,
      concurrent_session_policy: 'BLOCK_NEW',
      user_agent: 'Vitest Browser',
    });
    expect((await stored(created.attemptId)).ip).toEqual(expect.any(String));

    const second = await createExam({ durationMinutes: 45 });
    await readyStudent('fpTwo', second);
    data(await consent('fpTwo', second));
    const bad = data<Started>(
      await startWith('fpTwo', second, { 'x-device-fingerprint': 'not-a-hash' }),
      201,
    );
    expect((await stored(bad.attemptId)).device_fingerprint).toBeNull();

    // The organization setting is captured when the attempt starts, never changed afterwards.
    await sql`
      insert into system_settings (scope, organization_id, key, value)
      values ('ORGANIZATION', ${orgA}, 'exams.concurrent-session-policy',
              '"TERMINATE_PREVIOUS"'::jsonb)
    `.execute(database.db);
    try {
      const third = await createExam({ durationMinutes: 45 });
      await readyStudent('fpThree', third);
      data(await consent('fpThree', third));
      const terminating = data<Started>(await start('fpThree', third), 201);
      expect((await stored(terminating.attemptId)).concurrent_session_policy).toBe(
        'TERMINATE_PREVIOUS',
      );
      expect((await stored(created.attemptId)).concurrent_session_policy).toBe('BLOCK_NEW');
    } finally {
      await sql`
        delete from system_settings
        where organization_id = ${orgA} and key = 'exams.concurrent-session-policy'
      `.execute(database.db);
    }
  });

  it('freezes the exam questions into the attempt and refuses an exam without any', async () => {
    const examId = await createExam();
    const id = await readyStudent('snapshot', examId);
    data(await consent('snapshot', examId));
    const created = data<Started>(await start('snapshot', examId), 201);
    const stored = await database.db
      .selectFrom('exam_attempt_questions')
      .select(['question_id', 'position', 'section_name', 'visited_at'])
      .where('attempt_id', '=', created.attemptId)
      .orderBy('position')
      .execute();
    expect(stored.map((row) => row.question_id)).toEqual(poolQuestions);
    expect(stored.every((row) => row.section_name === 'General' && row.visited_at === null)).toBe(
      true,
    );

    const empty = await createExam({ noQuestions: true });
    const other = await readyStudent('no-questions', empty);
    data(await consent('no-questions', empty));
    const refused = await start('no-questions', empty);
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).code).toBe('EXAM_NOT_READY');
    expect(await attemptsOf(empty, other)).toHaveLength(0);
    expect(await attemptsOf(examId, id)).toHaveLength(1);
  });

  it('caps the deadline by the exam window and by the student’s slot', async () => {
    const shortWindow = await createExam({ durationMinutes: 45, endsInMinutes: 20 });
    await readyStudent('capWindow', shortWindow);
    data(await consent('capWindow', shortWindow));
    const windowed = data<Started>(await start('capWindow', shortWindow), 201);
    const [windowRow] = await attemptsOf(shortWindow, principals.get('capWindow')?.userId ?? '');
    // The attempt ends when the window does, not 45 minutes later.
    expect(new Date(windowed.expiresAt).getTime()).toBe(windowRow?.expires_at.getTime());
    expect(new Date(windowed.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(20 * MINUTE);
    expect(new Date(windowed.expiresAt).getTime() - Date.now()).toBeGreaterThan(18 * MINUTE);

    const withSlot = await createExam({ durationMinutes: 45, endsInMinutes: 120 });
    const mine = await slot(withSlot, -5, 15);
    const id = await student('capSlot');
    await pay(id, 'SUCCEEDED');
    await register(id, withSlot, 'CONFIRMED', mine);
    data(await consent('capSlot', withSlot));
    const slotted = data<Started>(await start('capSlot', withSlot), 201);
    const left = new Date(slotted.expiresAt).getTime() - Date.now();
    expect(left).toBeLessThanOrEqual(15 * MINUTE);
    expect(left).toBeGreaterThan(13 * MINUTE);
  });

  it('answers 403 EXAM_NOT_ELIGIBLE with every failed check, and creates nothing', async () => {
    const level2 = await createExam({ level: 2, startsInMinutes: 30, endsInMinutes: 90 });
    const id = await student('multi');
    await register(id, level2, 'PENDING_PAYMENT');
    const refused = await start('multi', level2);
    expect(refused.statusCode).toBe(403);
    const error = errorOf(refused);
    expect(error.code).toBe('EXAM_NOT_ELIGIBLE');
    expect(error.message).toBe('Student is not eligible to start this exam.');
    expect(error.details).toEqual([
      {
        field: 'REGISTRATION_FEE',
        issue: 'Registration fee payment is required before starting this exam.',
      },
      { field: 'REGISTRATION', issue: 'Your exam registration is not confirmed yet.' },
      {
        field: 'LEVEL_PROGRESSION',
        issue: 'You must qualify Level 1 before starting Level 2.',
      },
      {
        field: 'SCHEDULE',
        issue: 'This exam has not started yet. Please start the exam during the scheduled time.',
      },
      {
        field: 'CONSENT',
        issue: 'Please review and accept the exam consent before starting.',
      },
    ]);
    // No internals leak into a user-facing message.
    expect(JSON.stringify(error)).not.toMatch(/sql|postgres|constraint|stack/i);
    expect(await attemptsOf(level2, id)).toHaveLength(0);
    expect(
      auditEvents.some(
        (event) => event.action === 'exam-attempts.start.refused' && event.outcome === 'denied',
      ),
    ).toBe(true);
  });

  it('repeats every check on start, whatever the page showed a moment ago', async () => {
    const examId = await createExam();
    const id = await readyStudent('changing', examId);
    data(await consent('changing', examId));
    expect((await eligibility('changing', examId)).eligible).toBe(true);

    // The registration is cancelled between the page load and the click.
    await sql`update exam_registrations set status = 'CANCELLED' where exam_id = ${examId} and student_id = ${id}`.execute(
      database.db,
    );
    const refused = await start('changing', examId);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).details?.map((item) => item.field)).toEqual(['REGISTRATION']);
    expect(await attemptsOf(examId, id)).toHaveLength(0);

    // The window closes after the registration is restored.
    await sql`update exam_registrations set status = 'CONFIRMED' where exam_id = ${examId} and student_id = ${id}`.execute(
      database.db,
    );
    await sql`update exams set ends_at = now() - interval '1 minute' where id = ${examId}`.execute(
      database.db,
    );
    const closed = await start('changing', examId);
    expect(closed.statusCode).toBe(403);
    expect(errorOf(closed).details).toEqual([
      { field: 'SCHEDULE', issue: 'The exam window has closed.' },
    ]);
    expect(await attemptsOf(examId, id)).toHaveLength(0);
  });

  it('creates exactly one attempt for many simultaneous starts', async () => {
    const examId = await createExam();
    const id = await readyStudent('racer', examId);
    data(await consent('racer', examId));
    const responses = await Promise.all(Array.from({ length: 8 }, () => start('racer', examId)));
    expect(responses.filter((response) => response.statusCode === 201)).toHaveLength(1);
    const others = responses.filter((response) => response.statusCode !== 201);
    expect(others.every((response) => response.statusCode === 200)).toBe(true);
    const ids = new Set(
      responses.map((response) => response.json<{ data: Started }>().data.attemptId),
    );
    expect(ids.size).toBe(1);
    expect(await attemptsOf(examId, id)).toHaveLength(1);
  });

  // --- previous attempts and re-attempts -------------------------------------------------------

  it('blocks another attempt after a completed one', async () => {
    const examId = await createExam({ maxAttempts: 1 });
    const id = await readyStudent('done', examId);
    data(await consent('done', examId));
    await addAttempt(examId, id, await registrationOf(id, examId), 1, 'SUBMITTED');

    const view = await eligibility('done', examId);
    expect(view.eligible).toBe(false);
    expect(view.checks.previousAttempt).toEqual({
      passed: false,
      code: 'ATTEMPT_COMPLETED',
      message: 'You have already completed this exam and are not eligible for another attempt.',
    });
    expect(view.attempt).toMatchObject({ used: 1, max: 1 });
    const refused = await start('done', examId);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).details).toEqual([
      {
        field: 'PREVIOUS_ATTEMPT',
        issue: 'You have already completed this exam and are not eligible for another attempt.',
      },
    ]);
    expect(await attemptsOf(examId, id)).toHaveLength(1);
  });

  async function registrationOf(studentId: string, examId: string): Promise<string> {
    const row = await database.db
      .selectFrom('exam_registrations')
      .select('id')
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .executeTakeFirstOrThrow();
    return row.id;
  }

  it('allows a re-attempt within the exam’s attempt limit', async () => {
    const examId = await createExam({ maxAttempts: 2 });
    const id = await readyStudent('again', examId);
    data(await consent('again', examId));
    await addAttempt(examId, id, await registrationOf(id, examId), 1, 'SUBMITTED');

    const view = await eligibility('again', examId);
    expect(view.eligible).toBe(true);
    expect(view.checks.previousAttempt.message).toBe('A re-attempt is available for this exam.');
    expect(view.attempt).toMatchObject({ number: 2, used: 1, max: 2 });
    const second = data<Started>(await start('again', examId), 201);
    expect(second.attemptNumber).toBe(2);
    // Complete it: the limit of 2 is now used up.
    await sql`
      update exam_attempts set status = 'SUBMITTED', submitted_at = now() where id = ${second.attemptId}
    `.execute(database.db);
    expect((await eligibility('again', examId)).checks.previousAttempt.code).toBe(
      'ATTEMPT_COMPLETED',
    );
  });

  it('asks for the re-attempt fee, paid after the last attempt, when the exam charges one', async () => {
    const examId = await createExam({ maxAttempts: 2, fee: 500 });
    const id = await readyStudent('fee2', examId);
    data(await consent('fee2', examId));
    const registrationId = await registrationOf(id, examId);
    await addAttempt(examId, id, registrationId, 1, 'SUBMITTED');

    expect((await eligibility('fee2', examId)).checks.previousAttempt).toEqual({
      passed: false,
      code: 'REATTEMPT_FEE_UNPAID',
      message: 'The re-attempt fee must be paid before starting another attempt.',
    });
    // A payment made before the last attempt ended does not pay for the next one.
    await pay(id, 'SUCCEEDED', {
      purpose: 'EXAM_FEE',
      registrationId,
      paidAt: new Date(Date.now() - 120 * MINUTE),
    });
    expect((await eligibility('fee2', examId)).checks.previousAttempt.code).toBe(
      'REATTEMPT_FEE_UNPAID',
    );
    // A failed payment does not either.
    await pay(id, 'FAILED', { purpose: 'EXAM_FEE', registrationId });
    expect((await eligibility('fee2', examId)).checks.previousAttempt.code).toBe(
      'REATTEMPT_FEE_UNPAID',
    );
    expect((await start('fee2', examId)).statusCode).toBe(403);

    await pay(id, 'SUCCEEDED', { purpose: 'EXAM_FEE', registrationId });
    expect((await eligibility('fee2', examId)).checks.previousAttempt.passed).toBe(true);
    expect(data<Started>(await start('fee2', examId), 201).attemptNumber).toBe(2);
  });

  it('closes a running attempt whose deadline has passed and counts it as completed', async () => {
    const blocked = await createExam({ maxAttempts: 1 });
    const id = await readyStudent('expired', blocked);
    data(await consent('expired', blocked));
    const registrationId = await registrationOf(id, blocked);
    const stale = await addAttempt(blocked, id, registrationId, 1, 'IN_PROGRESS', {
      startedMinutesAgo: 120,
      expiresInMinutes: -60,
    });
    // Reading does not change anything, but already counts it as completed.
    const view = await eligibility('expired', blocked);
    expect(view.attempt).toMatchObject({ used: 1, existing: null });
    expect(view.checks.previousAttempt.code).toBe('ATTEMPT_COMPLETED');
    const refused = await start('expired', blocked);
    expect(refused.statusCode).toBe(403);
    const row = await database.db
      .selectFrom('exam_attempts')
      .select(['status', 'submitted_at', 'expires_at'])
      .where('id', '=', stale)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('AUTO_SUBMITTED');
    expect(row.submitted_at?.getTime()).toBe(row.expires_at.getTime());
    // The same finalization flow as every other submission: one submission and one receipt.
    const closed = await sql<{ submission_type: string; receipts: string }>`
      select s.submission_type, (select count(*) from exam_submission_receipts r
        where r.submission_id = s.id) as receipts
      from exam_submissions s where s.attempt_id = ${stale}`.execute(database.db);
    expect(closed.rows).toHaveLength(1);
    expect(closed.rows[0]).toMatchObject({ submission_type: 'TIMEOUT', receipts: '1' });

    // With a second try left, the new attempt gets the next number.
    const retry = await createExam({ maxAttempts: 2 });
    const retryStudent = await readyStudent('expired2', retry);
    data(await consent('expired2', retry));
    await addAttempt(
      retry,
      retryStudent,
      await registrationOf(retryStudent, retry),
      1,
      'IN_PROGRESS',
      {
        startedMinutesAgo: 120,
        expiresInMinutes: -60,
      },
    );
    expect(data<Started>(await start('expired2', retry), 201).attemptNumber).toBe(2);
    const attempts = await attemptsOf(retry, retryStudent);
    expect(attempts.map((attempt) => [attempt.attempt_number, attempt.status])).toEqual([
      [1, 'AUTO_SUBMITTED'],
      [2, 'IN_PROGRESS'],
    ]);
  });

  it('does not count an abandoned attempt, nor reuse its number', async () => {
    const examId = await createExam({ maxAttempts: 1 });
    const id = await readyStudent('abandoned', examId);
    data(await consent('abandoned', examId));
    await addAttempt(examId, id, await registrationOf(id, examId), 1, 'ABANDONED');
    const view = await eligibility('abandoned', examId);
    expect(view.eligible).toBe(true);
    expect(view.attempt).toMatchObject({ used: 0, number: 2 });
    expect(data<Started>(await start('abandoned', examId), 201).attemptNumber).toBe(2);
  });

  it('keeps one student’s data apart from another’s', async () => {
    const examId = await createExam();
    const a = await readyStudent('privA', examId);
    await readyStudent('privB', examId);
    data(await consent('privA', examId));
    data<Started>(await start('privA', examId), 201);
    // B sees nothing of A's consent or attempt.
    const view = await eligibility('privB', examId);
    expect(view.checks.consent.passed).toBe(false);
    expect(view.attempt.existing).toBeNull();
    expect(await attemptsOf(examId, a)).toHaveLength(1);
    expect((await start('privB', examId)).statusCode).toBe(403);
  });

  // --- declaration version ---------------------------------------------------------------------

  describe('consent version', () => {
    it('accepts the current version, or none, and returns the server instant under both names', async () => {
      const examId = await createExam();
      const id = await readyStudent('versioned', examId);
      const recorded = data<{
        consentRecorded: boolean;
        consentVersion: string;
        recordedAt: string;
        acceptedAt: string;
      }>(await consent('versioned', examId, { consentAccepted: true, consentVersion: '1.0' }));
      expect(recorded).toMatchObject({ consentRecorded: true, consentVersion: '1.0' });
      expect(recorded.recordedAt).toBe(recorded.acceptedAt);
      expect(recorded.recordedAt).toMatch(/Z$/);
      // Older clients send no version: still the current one is recorded (idempotently).
      const again = data<{ recordedAt: string; consentVersion: string }>(
        await consent('versioned', examId),
      );
      expect(again).toMatchObject({ consentVersion: '1.0', recordedAt: recorded.recordedAt });
      expect(
        await database.db
          .selectFrom('exam_consents')
          .select('id')
          .where('student_id', '=', id)
          .execute(),
      ).toHaveLength(1);
    });

    it('refuses a declaration version that is not the current one, and records nothing', async () => {
      const examId = await createExam();
      const id = await readyStudent('stale', examId);
      for (const version of ['1', '0.9', '2.0', '1.0.1']) {
        const refused = await consent('stale', examId, {
          consentAccepted: true,
          consentVersion: version,
        });
        expect(refused.statusCode, version).toBe(409);
        expect(errorOf(refused)).toMatchObject({
          code: 'CONFLICT',
          details: [
            {
              field: 'consentVersion',
              issue: 'The declaration was updated. Reload the page and read it again.',
            },
          ],
        });
      }
      expect(
        await database.db
          .selectFrom('exam_consents')
          .select('id')
          .where('student_id', '=', id)
          .execute(),
      ).toHaveLength(0);
      // The stored consent is of the current version only: an old row does not count.
      await sql`
        insert into exam_consents (organization_id, student_id, exam_id, consent_version)
        values (${orgA}, ${id}, ${examId}, '0.9')
      `.execute(database.db);
      expect((await eligibility('stale', examId)).checks.consent.passed).toBe(false);
      const empty = await consent('stale', examId, { consentAccepted: true, consentVersion: '' });
      expect(empty.statusCode).toBe(400);
    });
  });

  // --- instructions ----------------------------------------------------------------------------

  describe('instructions', () => {
    interface Instructions {
      examId: string;
      level: string;
      levelName: string;
      mode: string;
      durationMinutes: number;
      sections: number;
      totalQuestions: number | null;
      sectionList: {
        position: number;
        name: string;
        questionCount: number;
        durationMinutes: number | null;
      }[];
      markingScheme: {
        totalMarks: number;
        marksPerQuestion: number | null;
        negativeMarking: boolean;
        negativeMarksPerWrongAnswer: number | null;
      };
      passing: { overallPercentage: number | null };
      navigation: { mode: string; summary: string };
      submissionRules: string[];
      instructions: string[];
      technicalRequirements: {
        supportedBrowsers: { name: string; minVersion: number }[];
        minimumScreen: { width: number; height: number };
        webcam: string;
        microphone: string;
        fullscreen: string;
        internet: {
          maxLatencyMs: number;
          warnLatencyMs: number;
          minDownloadMbps: number | null;
          speedTest: boolean;
          speedTestBytes: number;
        };
      };
      proctoring: { enabled: boolean; summary: string; policy: { maxViolations: number | null } };
      fullscreenRequired: boolean;
      resumePolicy: {
        enabled: boolean;
        maxResumes: number;
        allowNewTabResume: boolean;
        allowBrowserRestart: boolean;
      };
      declaration: { version: string; text: string };
      eligibility: Eligibility;
    }
    const instructionsOf = async (who: string, examId: string) =>
      data<Instructions>(await call(who, 'GET', `${BASE}/${examId}/instructions`));

    /** A published template version (its sections are written while it is still a draft). */
    async function templateVersion(options: {
      navigation?: 'FREE' | 'LOCKED_SEQUENTIAL';
      negative?: number | null;
      passPercentage?: number | null;
      sections: { name: string; count: number; marks: number; minutes?: number | null }[];
    }): Promise<string> {
      const template = await database.db
        .insertInto('exam_templates')
        .values({ organization_id: orgA })
        .returning('id')
        .executeTakeFirstOrThrow();
      const version = await database.db
        .insertInto('exam_template_versions')
        .values({
          organization_id: orgA,
          template_id: template.id,
          version_number: 1,
          status: 'DRAFT',
          name: `Template ${run}`,
          category_id: category,
          exam_level_id: levels[1],
          template_type: 'ACTUAL',
          duration_minutes: 45,
          navigation_mode: options.navigation ?? 'FREE',
          negative_marking_enabled: options.negative != null,
          negative_marks: options.negative ?? null,
          overall_pass_percentage: options.passPercentage ?? null,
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
      for (const [index, section] of options.sections.entries()) {
        await sql`
          insert into exam_template_sections
            (version_id, position, name, question_count, topics, marks_per_question, duration_minutes)
          values (${version.id}, ${index + 1}, ${section.name}, ${section.count}, '[]'::jsonb,
            ${section.marks}, ${section.minutes ?? null})
        `.execute(database.db);
      }
      await sql`
        update exam_template_versions set status = 'PUBLISHED', published_at = now()
        where id = ${version.id}
      `.execute(database.db);
      await sql`update exam_templates set published_version = 1 where id = ${template.id}`.execute(
        database.db,
      );
      return version.id;
    }

    async function setRequirements(value: unknown): Promise<void> {
      await sql`
        delete from system_settings
        where organization_id = ${orgA} and key = 'exams.system-requirements'
      `.execute(database.db);
      if (value === null) return;
      await sql`
        insert into system_settings (scope, organization_id, key, value)
        values ('ORGANIZATION', ${orgA}, 'exams.system-requirements', ${JSON.stringify(value)}::jsonb)
      `.execute(database.db);
    }

    it('needs a signed-in student and answers 404 for an unknown, draft or foreign exam', async () => {
      const examId = await createExam();
      const url = (id: string) => `${BASE}/${id}/instructions`;
      expect((await call(null, 'GET', url(examId))).statusCode).toBe(401);
      expect((await call('portal', 'GET', url(examId))).statusCode).toBe(403);
      await student('instLost');
      const draft = await createExam({ status: 'DRAFT' });
      const foreign = await createExam({ organizationId: orgB, categoryId: foreignCategory });
      for (const id of [randomUUID(), draft, foreign]) {
        expect((await call('instLost', 'GET', url(id))).statusCode).toBe(404);
      }
      expect((await call('instLost', 'GET', url('nope'))).statusCode).toBe(400);
      // An ineligible student still gets the instructions (200), with the reasons embedded.
      const ok = await call('instLost', 'GET', url(examId));
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['cache-control']).toMatch(/no-store/);
    });

    it('falls back to the exam row when the exam has no template', async () => {
      const examId = await createExam({ durationMinutes: 50, passMarks: 40 });
      await readyStudent('instPlain', examId);
      const view = await instructionsOf('instPlain', examId);
      expect(view).toMatchObject({
        examId,
        level: 'LEVEL_1',
        levelName: 'Level 1',
        mode: 'ONLINE',
        durationMinutes: 50,
        sections: 0,
        totalQuestions: null,
        sectionList: [],
        markingScheme: {
          totalMarks: 100,
          marksPerQuestion: null,
          negativeMarking: false,
          negativeMarksPerWrongAnswer: null,
        },
        passing: { overallPercentage: 40 },
        navigation: {
          mode: 'FREE',
          summary: 'You can move between questions and sections in any order.',
        },
        declaration: {
          version: '1.0',
          text: 'I have read and understood the exam instructions and confirm that I am ready to start the examination under the stated rules.',
        },
        proctoring: { enabled: false, summary: 'This exam is not proctored.' },
      });
      expect(view.submissionRules).toContain(
        'The exam is submitted automatically when the time ends.',
      );
      expect(view.instructions).toContain(
        'There is no negative marking: a wrong answer does not lose marks.',
      );
      const withoutPass = await instructionsOf('instPlain', await createExam());
      expect(withoutPass.passing.overallPercentage).toBeNull();
    });

    it('reads sections, marking, navigation and passing from the template version', async () => {
      const versionId = await templateVersion({
        navigation: 'LOCKED_SEQUENTIAL',
        negative: 0.25,
        passPercentage: 40,
        sections: [
          { name: 'Arithmetic', count: 5, marks: 2, minutes: 15 },
          { name: 'Logic', count: 3, marks: 4 },
        ],
      });
      const examId = await createExam({ templateVersionId: versionId });
      await readyStudent('instTemplate', examId);
      const view = await instructionsOf('instTemplate', examId);
      expect(view.sections).toBe(2);
      expect(view.totalQuestions).toBe(8);
      expect(view.sectionList).toEqual([
        { position: 1, name: 'Arithmetic', questionCount: 5, durationMinutes: 15 },
        { position: 2, name: 'Logic', questionCount: 3, durationMinutes: null },
      ]);
      // 5 x 2 + 3 x 4 marks; the sections differ, so there is no common value.
      expect(view.markingScheme).toEqual({
        totalMarks: 22,
        marksPerQuestion: null,
        negativeMarking: true,
        negativeMarksPerWrongAnswer: 0.25,
      });
      expect(view.passing).toEqual({ overallPercentage: 40 });
      expect(view.navigation).toEqual({
        mode: 'LOCKED_SEQUENTIAL',
        summary:
          'You must answer the sections in order. You cannot return to a section after you leave it.',
      });
      expect(view.instructions[0]).toBe(
        'Negative marking applies: each wrong answer loses 0.25 marks.',
      );

      const same = await templateVersion({
        sections: [
          { name: 'A', count: 7, marks: 1 },
          { name: 'B', count: 7, marks: 1 },
        ],
      });
      const uniform = await instructionsOf(
        'instTemplate',
        await createExam({ templateVersionId: same }),
      );
      expect(uniform.markingScheme).toMatchObject({
        totalMarks: 14,
        marksPerQuestion: 1,
        negativeMarking: false,
      });
      expect(uniform.passing.overallPercentage).toBeNull();
    });

    it('never returns questions, answers or explanations', async () => {
      const versionId = await templateVersion({ sections: [{ name: 'Only', count: 2, marks: 1 }] });
      const examId = await createExam({ templateVersionId: versionId });
      await readyStudent('instLeak', examId);
      const raw = (await call('instLeak', 'GET', `${BASE}/${examId}/instructions`)).body;
      expect(raw).not.toMatch(
        /"(answerKey|answer_key|correctAnswer|correctOptionId|isCorrect|explanation|stem|options|questions)"/i,
      );
    });

    it('embeds the same eligibility as the eligibility endpoint, consent included', async () => {
      const examId = await createExam();
      await readyStudent('instElig', examId);
      const before = await instructionsOf('instElig', examId);
      const direct = await eligibility('instElig', examId);
      expect({ ...before.eligibility, serverTime: '' }).toEqual({ ...direct, serverTime: '' });
      expect(before.eligibility).toMatchObject({ eligible: false, consentVersion: '1.0' });
      expect(before.eligibility.checks.consent.passed).toBe(false);
      data(await consent('instElig', examId, { consentAccepted: true, consentVersion: '1.0' }));
      const after = await instructionsOf('instElig', examId);
      expect(after.eligibility.eligible).toBe(true);
      expect(after.eligibility.checks.consent.passed).toBe(true);
    });

    it('derives webcam, microphone and fullscreen from the exam’s proctoring', async () => {
      const plain = await createExam({ proctoring: false });
      const proctored = await createExam({ proctoring: true });
      await student('instProctor');
      const off = await instructionsOf('instProctor', plain);
      expect(off.proctoring.enabled).toBe(false);
      expect(off.technicalRequirements).toMatchObject({
        webcam: 'NOT_REQUIRED',
        microphone: 'NOT_REQUIRED',
        fullscreen: 'OPTIONAL',
        minimumScreen: { width: 1024, height: 768 },
        internet: {
          maxLatencyMs: 800,
          warnLatencyMs: 300,
          minDownloadMbps: 1,
          speedTest: false,
          speedTestBytes: 65_536,
        },
      });
      expect(off.technicalRequirements.supportedBrowsers.map((browser) => browser.name)).toEqual([
        'Chrome',
        'Edge',
        'Firefox',
        'Safari',
      ]);
      const on = await instructionsOf('instProctor', proctored);
      expect(on.proctoring).toEqual({
        enabled: true,
        summary: 'Your webcam and microphone must stay on during the exam.',
        policy: { maxViolations: 5 },
      });
      expect(on.fullscreenRequired).toBe(true);
      expect(on.resumePolicy).toEqual({
        enabled: true,
        maxResumes: 5,
        allowNewTabResume: true,
        allowBrowserRestart: true,
      });
      expect(on.technicalRequirements).toMatchObject({
        webcam: 'REQUIRED',
        microphone: 'REQUIRED',
        fullscreen: 'REQUIRED',
      });
    });

    it('lets an organization override the requirements without a deployment', async () => {
      const examId = await createExam({ proctoring: true });
      await student('instOverride');
      try {
        await setRequirements({
          webcam: 'OPTIONAL',
          minimumScreen: { width: 1280, height: 720 },
          internet: {
            maxLatencyMs: 500,
            warnLatencyMs: 900,
            speedTest: true,
            speedTestBytes: 99_999,
            minDownloadMbps: null,
          },
        });
        const view = await instructionsOf('instOverride', examId);
        expect(view.technicalRequirements).toMatchObject({
          // Overridden fields change; the rest keep the defaults (proctoring still requires these).
          webcam: 'OPTIONAL',
          microphone: 'REQUIRED',
          fullscreen: 'REQUIRED',
          minimumScreen: { width: 1280, height: 720 },
          internet: {
            maxLatencyMs: 500,
            // A warning threshold above the failing one is clamped, never inverted.
            warnLatencyMs: 500,
            minDownloadMbps: null,
            speedTest: true,
            speedTestBytes: 99_999,
          },
        });
        expect(view.technicalRequirements.supportedBrowsers).toHaveLength(4);

        // A value that breaks the schema is ignored: the defaults apply, nothing crashes.
        await setRequirements({ webcam: 'MAYBE', unknownField: true });
        const ignored = await instructionsOf('instOverride', examId);
        expect(ignored.technicalRequirements.webcam).toBe('REQUIRED');
        await setRequirements({ internet: { speedTestBytes: 999_999 } });
        const tooBig = await instructionsOf('instOverride', examId);
        expect(tooBig.technicalRequirements.internet.speedTestBytes).toBe(65_536);
      } finally {
        await setRequirements(null);
      }
    });
  });

  // --- system check ----------------------------------------------------------------------------

  describe('system check', () => {
    const passed = (checkName: string, extra: Record<string, unknown> = {}) => ({
      check: checkName,
      status: 'PASSED',
      message: `${checkName} ok`,
      ...extra,
    });
    const check = (who: string | null, examId: string, body: unknown) =>
      call(who, 'POST', `${BASE}/${examId}/system-check`, body);
    const sessionId = () => `CHECK-${randomUUID().slice(0, 12)}`;
    const rowsOf = (studentId: string, examId: string) =>
      database.db
        .selectFrom('exam_system_checks')
        .select([
          'check_session_id',
          'overall_status',
          'results',
          'ip',
          'user_agent',
          'created_at',
          'organization_id',
        ])
        .where('student_id', '=', studentId)
        .where('exam_id', '=', examId)
        .execute();

    it('needs a signed-in student and answers 404 for an unknown, draft or foreign exam', async () => {
      const examId = await createExam();
      const body = { checkSessionId: sessionId(), results: [passed('BROWSER')] };
      expect((await check(null, examId, body)).statusCode).toBe(401);
      expect((await check('portal', examId, body)).statusCode).toBe(403);
      expect((await check('schoolAdmin', examId, body)).statusCode).toBe(403);
      await student('chkLost');
      const draft = await createExam({ status: 'DRAFT' });
      const foreign = await createExam({ organizationId: orgB, categoryId: foreignCategory });
      for (const id of [randomUUID(), draft, foreign]) {
        expect((await check('chkLost', id, body)).statusCode).toBe(404);
      }
    });

    it('rejects an invalid body with 400', async () => {
      const examId = await createExam();
      const id = await student('chkBad');
      const valid = { checkSessionId: 'CHECK-1001', results: [passed('BROWSER')] };
      const manyDetails = Object.fromEntries(
        Array.from({ length: 11 }, (_, index) => [`k${String(index)}`, index]),
      );
      const bad: [string, unknown][] = [
        ['no body fields', {}],
        ['no results', { checkSessionId: 'CHECK-1001' }],
        ['empty results', { ...valid, results: [] }],
        ['session id too short', { ...valid, checkSessionId: 'short' }],
        ['session id too long', { ...valid, checkSessionId: 'A'.repeat(65) }],
        ['session id characters', { ...valid, checkSessionId: 'CHECK 1001!' }],
        ['unknown field', { ...valid, extra: 1 }],
        ['unknown check', { ...valid, results: [passed('PRINTER')] }],
        [
          'CHECKING is not stored',
          { ...valid, results: [{ check: 'BROWSER', status: 'CHECKING' }] },
        ],
        ['unknown status', { ...valid, results: [{ check: 'BROWSER', status: 'GREAT' }] }],
        ['the same check twice', { ...valid, results: [passed('BROWSER'), passed('BROWSER')] }],
        ['unknown result field', { ...valid, results: [{ ...passed('BROWSER'), extra: true }] }],
        [
          'message too long',
          { ...valid, results: [passed('BROWSER', { message: 'x'.repeat(301) })] },
        ],
        [
          'nested details',
          { ...valid, results: [passed('BROWSER', { details: { nested: { a: 1 } } })] },
        ],
        ['array details', { ...valid, results: [passed('BROWSER', { details: ['a'] })] }],
        [
          'long detail string',
          { ...valid, results: [passed('BROWSER', { details: { a: 'x'.repeat(101) } })] },
        ],
        ['too many details', { ...valid, results: [passed('BROWSER', { details: manyDetails })] }],
        ['results not an array', { ...valid, results: 'BROWSER' }],
      ];
      for (const [name, body] of bad) {
        const response = await check('chkBad', examId, body);
        expect(response.statusCode, name).toBe(400);
        expect(errorOf(response).code, name).toBe('VALIDATION_FAILED');
      }
      expect(await rowsOf(id, examId)).toHaveLength(0);
    });

    it('stores what was reported with the server’s time, address and user agent', async () => {
      const examId = await createExam();
      const id = await student('chkOk');
      const session = sessionId();
      const reported = [
        passed('BROWSER', { details: { browser: 'Chrome', version: '156', mobile: false } }),
        passed('SCREEN_RESOLUTION', { details: { width: 1920, height: 1080 } }),
        { check: 'FULLSCREEN', status: 'NOT_REQUIRED' },
      ];
      const response = await check('chkOk', examId, { checkSessionId: session, results: reported });
      expect(response.statusCode).toBe(201);
      const body = response.json<{
        data: {
          recorded: boolean;
          checkSessionId: string;
          overallStatus: string;
          recordedAt: string;
        };
      }>().data;
      expect(body).toMatchObject({
        recorded: true,
        checkSessionId: session,
        overallStatus: 'PASSED',
      });
      expect(body.recordedAt).toMatch(/Z$/);
      expect(Math.abs(new Date(body.recordedAt).getTime() - Date.now())).toBeLessThan(30_000);

      const [row] = await rowsOf(id, examId);
      expect(row).toMatchObject({
        check_session_id: session,
        overall_status: 'PASSED',
        organization_id: orgA,
      });
      expect(row?.ip).toEqual(expect.any(String));
      expect(row?.results).toEqual(reported);
      expect(
        auditEvents.some((event) => event.action === 'exam-attempts.system-check.recorded'),
      ).toBe(true);
    });

    it('computes the overall status on the server', async () => {
      const examId = await createExam();
      await student('chkStatus');
      const names = [
        'BROWSER',
        'WEBCAM',
        'MICROPHONE',
        'INTERNET',
        'SCREEN_RESOLUTION',
        'FULLSCREEN',
      ];
      const overall = async (statuses: string[]) => {
        const results = statuses.map((status, index) => ({ check: names[index], status }));
        const response = await check('chkStatus', examId, {
          checkSessionId: sessionId(),
          results,
        });
        return response.json<{ data: { overallStatus: string } }>().data.overallStatus;
      };
      expect(await overall(['PASSED', 'NOT_REQUIRED'])).toBe('PASSED');
      expect(await overall(['PASSED', 'WARNING', 'NOT_REQUIRED'])).toBe('WARNING');
      expect(await overall(['WARNING', 'FAILED', 'PASSED'])).toBe('FAILED');
      expect(await overall(['NOT_REQUIRED'])).toBe('PASSED');
    });

    it('is idempotent per check session and keeps the first report', async () => {
      const examId = await createExam();
      const id = await student('chkIdem');
      const session = sessionId();
      const first = await check('chkIdem', examId, {
        checkSessionId: session,
        results: [passed('BROWSER')],
      });
      expect(first.statusCode).toBe(201);
      const firstBody = first.json<{ data: { recordedAt: string; overallStatus: string } }>().data;
      const repeat = await check('chkIdem', examId, {
        checkSessionId: session,
        results: [{ check: 'BROWSER', status: 'FAILED' }],
      });
      expect(repeat.statusCode).toBe(200);
      expect(repeat.json<{ data: unknown }>().data).toMatchObject({
        recorded: true,
        checkSessionId: session,
        overallStatus: firstBody.overallStatus,
        recordedAt: firstBody.recordedAt,
      });
      expect(await rowsOf(id, examId)).toHaveLength(1);
      // The same session id of another student is a different row.
      await student('chkIdem2');
      const other = await check('chkIdem2', examId, {
        checkSessionId: session,
        results: [passed('BROWSER')],
      });
      expect(other.statusCode).toBe(201);
    });

    it('allows at most 30 runs per exam per hour', async () => {
      const examId = await createExam();
      const otherExam = await createExam();
      const id = await student('chkLimit');
      const session = (index: number) => `RUN-${String(index).padStart(4, '0')}-${run}`;
      const body = (index: number) => ({
        checkSessionId: session(index),
        results: [passed('BROWSER')],
      });
      for (let index = 0; index < 30; index += 1) {
        expect((await check('chkLimit', examId, body(index))).statusCode, String(index)).toBe(201);
      }
      const blocked = await check('chkLimit', examId, body(9999));
      expect(blocked.statusCode).toBe(429);
      expect(errorOf(blocked).code).toBe('RATE_LIMITED');
      expect(await rowsOf(id, examId)).toHaveLength(30);
      // A repeat of a stored run still answers (idempotent); other exams and students are unaffected.
      expect((await check('chkLimit', examId, body(0))).statusCode).toBe(200);
      expect((await check('chkLimit', otherExam, body(0))).statusCode).toBe(201);
      await student('chkLimit2');
      expect((await check('chkLimit2', examId, body(0))).statusCode).toBe(201);
      // Runs older than an hour no longer count.
      await sql`
        update exam_system_checks set created_at = now() - interval '2 hours'
        where student_id = ${id} and exam_id = ${examId}
      `.execute(database.db);
      expect((await check('chkLimit', examId, body(9999))).statusCode).toBe(201);
    });

    it('never affects eligibility or starting', async () => {
      const examId = await createExam();
      await readyStudent('chkStart', examId);
      data(await consent('chkStart', examId));
      // Start needs no recorded check...
      const before = await eligibility('chkStart', examId);
      expect(before.eligible).toBe(true);
      // ...and a failed one does not block it.
      const failedRun = await check('chkStart', examId, {
        checkSessionId: sessionId(),
        results: [{ check: 'WEBCAM', status: 'FAILED', message: 'No camera found.' }],
      });
      expect(failedRun.statusCode).toBe(201);
      expect((await eligibility('chkStart', examId)).checks).toEqual(before.checks);
      expect(data<Started>(await start('chkStart', examId), 201).status).toBe('IN_PROGRESS');
    });
  });

  // --- connectivity ----------------------------------------------------------------------------

  describe('connectivity', () => {
    const PING = '/api/v1/system/health/connectivity';

    it('answers a tiny public response with no cache and nothing about the infrastructure', async () => {
      const response = await call(null, 'GET', PING);
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toMatch(/no-store/);
      const body = response.json<{ data: { ok: boolean; serverTime: string } }>();
      expect(Object.keys(body.data).sort()).toEqual(['ok', 'serverTime']);
      expect(body.data.ok).toBe(true);
      expect(Math.abs(new Date(body.data.serverTime).getTime() - Date.now())).toBeLessThan(30_000);
      expect(response.body).not.toMatch(/postgres|version|hostname|express|database/i);
    });

    it('serves random, incompressible bytes of the requested size, without caching or encoding', async () => {
      const response = await call(null, 'GET', `${PING}/payload`);
      expect(response.statusCode).toBe(200);
      expect(response.rawBody.length).toBe(65_536);
      expect(response.headers['content-type']).toMatch(/application\/octet-stream/);
      expect(response.headers['cache-control']).toMatch(/no-store/);
      expect(response.headers['content-encoding']).toBe('identity');
      expect(response.headers['content-length']).toBe('65536');
      // Random: two downloads differ, and the bytes are not one repeated value.
      const second = await call(null, 'GET', `${PING}/payload`);
      expect(second.rawBody.equals(response.rawBody)).toBe(false);
      expect(new Set(response.rawBody).size).toBeGreaterThan(200);

      for (const size of [1, 1024, 131_072]) {
        const sized = await call(null, 'GET', `${PING}/payload?size=${String(size)}`);
        expect(sized.statusCode, String(size)).toBe(200);
        expect(sized.rawBody.length).toBe(size);
      }
    });

    it('refuses sizes outside 1 to 131072', async () => {
      for (const size of ['0', '-5', '131073', '99999999', 'abc', '1.5']) {
        const response = await call(null, 'GET', `${PING}/payload?size=${size}`);
        expect(response.statusCode, size).toBe(400);
        expect(response.headers['content-type']).toMatch(/json/);
      }
    });

    it('shares one allowance of 60 requests a minute between the two endpoints', async () => {
      let limited: InjectResponse | undefined;
      for (let index = 0; index < 70 && !limited; index += 1) {
        const path = index % 2 === 0 ? PING : `${PING}/payload?size=16`;
        const response = await call(null, 'GET', path);
        if (response.statusCode === 429) limited = response;
      }
      expect(limited).toBeDefined();
      if (limited) expect(errorOf(limited).code).toBe('RATE_LIMITED');
      // Both endpoints are now limited together, and the rest of the API is not affected.
      expect((await call(null, 'GET', PING)).statusCode).toBe(429);
      expect((await call(null, 'GET', `${PING}/payload`)).statusCode).toBe(429);
      expect((await get('ready', await createExam())).statusCode).toBe(200);
    });
  });

  describe('resume policy capture', () => {
    async function setResumePolicy(value: unknown): Promise<void> {
      await sql`
        delete from system_settings
        where organization_id = ${orgA} and key = 'exams.resume-policy'
      `.execute(database.db);
      if (value === null) return;
      await sql`
        insert into system_settings (scope, organization_id, key, value)
        values ('ORGANIZATION', ${orgA}, 'exams.resume-policy', ${JSON.stringify(value)}::jsonb)
      `.execute(database.db);
    }
    const attemptPolicy = (attemptId: string) =>
      database.db
        .selectFrom('exam_attempts')
        .select(['max_resumes', 'resume_policy'])
        .where('id', '=', attemptId)
        .executeTakeFirstOrThrow();

    async function policyTemplate(policy: unknown): Promise<string> {
      const template = await database.db
        .insertInto('exam_templates')
        .values({ organization_id: orgA })
        .returning('id')
        .executeTakeFirstOrThrow();
      const version = await database.db
        .insertInto('exam_template_versions')
        .values({
          organization_id: orgA,
          template_id: template.id,
          version_number: 1,
          status: 'DRAFT',
          name: `Policy template ${run}`,
          category_id: category,
          exam_level_id: levels[1],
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
          resume_policy: policy === null ? null : JSON.stringify(policy),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await sql`
        insert into exam_template_sections
          (version_id, position, name, question_count, topics, marks_per_question)
        values (${version.id}, 1, 'All', 1, '[]'::jsonb, 1)
      `.execute(database.db);
      await sql`
        update exam_template_versions set status = 'PUBLISHED', published_at = now()
        where id = ${version.id}
      `.execute(database.db);
      return version.id;
    }

    it('captures the built-in default, then the organization setting, on the attempt', async () => {
      try {
        const plain = await createExam();
        await readyStudent('policyDefault', plain);
        data(await consent('policyDefault', plain));
        const a = data<Started>(await start('policyDefault', plain), 201);
        expect(await attemptPolicy(a.attemptId)).toMatchObject({
          max_resumes: 5,
          resume_policy: {
            enabled: true,
            maxResumes: 5,
            allowNewTabResume: true,
            allowBrowserRestart: true,
            timerContinuesWhileOffline: true,
          },
        });

        await setResumePolicy({ maxResumes: 2, allowNewTabResume: false });
        const exam = await createExam();
        await readyStudent('policyOrg', exam);
        data(await consent('policyOrg', exam));
        const b = data<Started>(await start('policyOrg', exam), 201);
        expect(await attemptPolicy(b.attemptId)).toMatchObject({
          max_resumes: 2,
          resume_policy: { maxResumes: 2, allowNewTabResume: false, allowBrowserRestart: true },
        });

        // Changing the setting later never touches the running attempt.
        await setResumePolicy({ maxResumes: 9 });
        expect((await attemptPolicy(b.attemptId)).max_resumes).toBe(2);
        const view = data<{ maxResumes: number }>(
          await call('policyOrg', 'GET', `/api/v1/student/exam-attempts/${b.attemptId}/status`),
        );
        expect(view.maxResumes).toBe(2);
      } finally {
        await setResumePolicy(null);
      }
    });

    it('prefers the template version’s policy over the organization setting', async () => {
      try {
        await setResumePolicy({ maxResumes: 7 });
        const withPolicy = await policyTemplate({
          enabled: true,
          maxResumes: 1,
          allowNewTabResume: true,
          allowBrowserRestart: false,
          timerContinuesWhileOffline: true,
        });
        const exam = await createExam({ templateVersionId: withPolicy });
        await readyStudent('policyTemplate', exam);
        data(await consent('policyTemplate', exam));
        const a = data<Started>(await start('policyTemplate', exam), 201);
        expect(await attemptPolicy(a.attemptId)).toMatchObject({
          max_resumes: 1,
          resume_policy: { maxResumes: 1, allowBrowserRestart: false },
        });

        // A template without its own policy falls back to the organization setting.
        const without = await policyTemplate(null);
        const second = await createExam({ templateVersionId: without });
        await readyStudent('policyFallback', second);
        data(await consent('policyFallback', second));
        const b = data<Started>(await start('policyFallback', second), 201);
        expect((await attemptPolicy(b.attemptId)).max_resumes).toBe(7);
      } finally {
        await setResumePolicy(null);
      }
    });
  });

  describe('proctoring policy capture', () => {
    async function setProctoringPolicy(value: unknown): Promise<void> {
      await sql`
        delete from system_settings
        where organization_id = ${orgA} and key = 'exams.proctoring-policy'
      `.execute(database.db);
      if (value === null) return;
      await sql`
        insert into system_settings (scope, organization_id, key, value)
        values ('ORGANIZATION', ${orgA}, 'exams.proctoring-policy', ${JSON.stringify(value)}::jsonb)
      `.execute(database.db);
    }
    const attemptProctoring = async (attemptId: string) =>
      (
        await database.db
          .selectFrom('exam_attempts')
          .select('proctoring_policy')
          .where('id', '=', attemptId)
          .executeTakeFirstOrThrow()
      ).proctoring_policy;

    it('captures the default, then the organization setting, and never changes a running attempt', async () => {
      try {
        const plain = await createExam();
        await readyStudent('proctorDefault', plain);
        data(await consent('proctorDefault', plain));
        const a = data<Started>(await start('proctorDefault', plain), 201);
        expect(await attemptProctoring(a.attemptId)).toEqual({
          enabled: true,
          maxViolations: 5,
          flagAfter: 3,
          action: 'FLAG_FOR_REVIEW',
        });

        await setProctoringPolicy({ maxViolations: 2, flagAfter: 1, action: 'FORCE_SUBMIT' });
        const exam = await createExam();
        await readyStudent('proctorOrg', exam);
        data(await consent('proctorOrg', exam));
        const b = data<Started>(await start('proctorOrg', exam), 201);
        expect(await attemptProctoring(b.attemptId)).toEqual({
          enabled: true,
          maxViolations: 2,
          flagAfter: 1,
          action: 'FORCE_SUBMIT',
        });
        await setProctoringPolicy({ maxViolations: 9, action: 'WARN' });
        expect(await attemptProctoring(b.attemptId)).toMatchObject({ maxViolations: 2 });
      } finally {
        await setProctoringPolicy(null);
      }
    });
  });
});
