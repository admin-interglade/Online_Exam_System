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
 * "My Exams" (docs/my-exams-api.md) against PostgreSQL: which exams are upcoming or past, the
 * start state from the real checks, result visibility, pagination and filters, the calendar
 * file, and that repeated starts never duplicate an attempt. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const BASE = '/api/v1/student/exams';

interface Upcoming {
  examId: string;
  examName: string;
  level: string;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  registrationStatus: string;
  eligibilityStatus: string;
  canStart: boolean;
  action: string | null;
  attemptId: string | null;
}
interface Past {
  examId: string;
  attemptId: string | null;
  score: number | null;
  totalMarks: number | null;
  percentage: number | null;
  resultStatus: string;
  qualificationStatus: string | null;
  hasResult: boolean;
  hasScorecard: boolean;
}
interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
interface MyExams {
  serverTime: string;
  timezone: string;
  upcoming?: { items: Upcoming[]; pagination: Pagination };
  past?: { items: Past[]; pagination: Pagination };
  filters: { levels: { level: string; levelName: string }[]; examCycles: string[] };
}

describe.skipIf(!url)('my exams (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome?: string }[];
  let sequence = 0;
  let category: string;
  let foreignCategory: string;
  const levels: Record<1 | 2, string> = { 1: '', 2: '' };
  let foreignLevel: string;
  let poolQuestions: string[] = [];

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, organizationId: string, categoryId: string | null = null) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `me.${run}.${n}@example.com`,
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
    const principal: Principal = {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    return principal;
  }

  async function student(name: string, organizationId = orgA, categoryId = category) {
    principals.set(name, await createUser(ROLES.STUDENT, organizationId, categoryId));
    return principals.get(name)?.userId ?? '';
  }

  async function createExam(
    options: {
      title?: string;
      level?: 1 | 2;
      status?: 'PUBLISHED' | 'CLOSED' | 'CANCELLED' | 'DRAFT';
      startsInMinutes?: number;
      endsInMinutes?: number;
      organizationId?: string;
    } = {},
  ): Promise<string> {
    sequence += 1;
    const foreign = options.organizationId === orgB;
    const status = options.status ?? 'PUBLISHED';
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: options.organizationId ?? orgA,
        category_id: foreign ? foreignCategory : category,
        exam_level_id: foreign ? foreignLevel : levels[options.level ?? 1],
        code: `ME-${run}-${String(sequence)}`,
        title: options.title ?? `Exam ${String(sequence)}`,
        status,
        starts_at: new Date(Date.now() + (options.startsInMinutes ?? -30) * MINUTE),
        ends_at: new Date(Date.now() + (options.endsInMinutes ?? 120) * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: status === 'DRAFT' ? null : new Date(),
        cancelled_at: status === 'CANCELLED' ? new Date() : null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (!foreign) {
      await attachExamQuestions(
        database.db,
        row.id,
        poolQuestions.map((id) => ({ id })),
      );
    }
    return row.id;
  }

  async function payRegistrationFee(studentId: string, organizationId = orgA) {
    await database.db
      .insertInto('payments')
      .values({
        organization_id: organizationId,
        school_id: null,
        student_id: studentId,
        purpose: 'REGISTRATION_FEE',
        exam_registration_id: null,
        amount: '100.00',
        status: 'SUCCEEDED',
        provider: 'mock',
        idempotency_key: `me-${randomUUID()}`,
        paid_at: new Date(),
      })
      .execute();
  }

  async function register(
    studentId: string,
    examId: string,
    status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' = 'CONFIRMED',
    organizationId = orgA,
  ): Promise<string> {
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${organizationId}, ${examId}, ${studentId}, ${status},
        ${status === 'CONFIRMED' ? new Date() : null})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function addAttempt(
    examId: string,
    studentId: string,
    registrationId: string,
    status: 'IN_PROGRESS' | 'SUBMITTED' | 'ABANDONED',
  ): Promise<string> {
    const running = status === 'IN_PROGRESS';
    const { rows } = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${orgA}, ${examId}, ${studentId}, ${registrationId}, 1, ${status},
        ${new Date(Date.now() - 20 * MINUTE)},
        ${new Date(Date.now() + (running ? 25 : -5) * MINUTE)},
        ${status === 'SUBMITTED' ? new Date(Date.now() - 10 * MINUTE) : null})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  /** A result row of `status`, with the active COMPLETED evaluation the result API reads. */
  async function addResult(
    examId: string,
    studentId: string,
    attemptId: string,
    status: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD',
  ) {
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${orgA}, ${attemptId}, ${examId}, ${studentId}, ${category}, 1, 1, 'COMPLETED', true,
              100, 82, 82, 'PASS', 'QUALIFIED', 'LEVEL_2')
    `.execute(database.db);
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, published_at)
      values (${orgA}, ${examId}, ${studentId}, ${attemptId}, 100, 82, 82, 'PASS', ${status},
        ${status === 'PUBLISHED' ? new Date() : null})
    `.execute(database.db);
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
  const myExams = async (who: string, query = '') =>
    data<MyExams>(await call(who, 'GET', `${BASE}/my-exams${query ? `?${query}` : ''}`));
  const upcomingOf = async (who: string, query = 'tab=upcoming') =>
    (await myExams(who, query)).upcoming?.items ?? [];
  const pastOf = async (who: string, query = 'tab=past') =>
    (await myExams(who, query)).past?.items ?? [];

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
    foreignCategory = await newCategory(orgB, 'Foreign');
    const newLevel = async (organizationId: string, code: string, name: string, order: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: organizationId, code, name, sequence: order })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    levels[1] = await newLevel(orgA, 'Level 1', 'Level 1', 1);
    levels[2] = await newLevel(orgA, 'Level-2', 'Level 2', 2);
    foreignLevel = await newLevel(orgB, 'Level 1', 'Level 1', 1);
    poolQuestions = (
      await Promise.all(
        [1, 2].map(() =>
          createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category }),
        ),
      )
    ).map((question) => question.id);
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN, orgA));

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

  // --- upcoming ---------------------------------------------------------------------------------

  it('lists only the student’s own upcoming exams, with the state the start checks give', async () => {
    const me = await student('upcoming');
    const other = await student('upcomingOther');
    await payRegistrationFee(me);
    const live = await createExam({ title: `Live ${run}` });
    const later = await createExam({
      startsInMinutes: 3 * 24 * 60,
      endsInMinutes: 3 * 24 * 60 + 60,
    });
    const unpaid = await createExam();
    const notMine = await createExam();
    const cancelledRegistration = await createExam();
    const ended = await createExam({ startsInMinutes: -120, endsInMinutes: -60 });
    await register(me, live);
    await register(me, later);
    await register(me, unpaid, 'PENDING_PAYMENT');
    await register(other, notMine);
    await register(me, cancelledRegistration, 'CANCELLED');
    await register(me, ended);

    const body = await myExams('upcoming', 'tab=upcoming');
    expect(body.past).toBeUndefined();
    expect(body.timezone).toBeTruthy();
    expect(Number.isNaN(Date.parse(body.serverTime))).toBe(false);
    const items = body.upcoming?.items ?? [];
    expect(items.map((item) => item.examId).sort()).toEqual([live, later, unpaid].sort());
    // Sorted by start time: the live one first, the one in three days last.
    expect(items.at(-1)?.examId).toBe(later);

    const byId = new Map(items.map((item) => [item.examId, item]));
    expect(byId.get(live)).toMatchObject({
      status: 'LIVE',
      canStart: true,
      action: 'START',
      registrationStatus: 'REGISTERED',
      eligibilityStatus: 'ELIGIBLE',
      level: 'LEVEL_1',
    });
    expect(byId.get(later)).toMatchObject({ status: 'UPCOMING', canStart: false, action: null });
    expect(byId.get(unpaid)).toMatchObject({
      status: 'REGISTRATION_INCOMPLETE',
      registrationStatus: 'PENDING_PAYMENT',
      canStart: false,
    });
    expect(Date.parse(byId.get(later)?.startAt ?? '')).toBeGreaterThan(Date.now());
  });

  it('offers Continue for a running attempt and keeps a finished exam out of upcoming', async () => {
    const me = await student('running');
    await payRegistrationFee(me);
    const running = await createExam();
    const finished = await createExam();
    const runningRegistration = await register(me, running);
    const finishedRegistration = await register(me, finished);
    const attemptId = await addAttempt(running, me, runningRegistration, 'IN_PROGRESS');
    await addAttempt(finished, me, finishedRegistration, 'SUBMITTED');

    const items = await upcomingOf('running');
    expect(items.map((item) => item.examId)).toEqual([running]);
    expect(items[0]).toMatchObject({ status: 'IN_PROGRESS', attemptId });
  });

  it('never shows another organization’s or a draft exam', async () => {
    const me = await student('isolated');
    const foreign = await createExam({ organizationId: orgB });
    const draft = await createExam({ status: 'DRAFT' });
    await register(me, foreign, 'CONFIRMED', orgB);
    await register(me, draft);
    expect(await upcomingOf('isolated')).toEqual([]);
    expect(await pastOf('isolated')).toEqual([]);
  });

  // --- past -------------------------------------------------------------------------------------

  it('shows scores only for a published result, and a missed exam as not attempted', async () => {
    const me = await student('past');
    const published = await createExam({ startsInMinutes: -300, endsInMinutes: -200 });
    const pending = await createExam({ startsInMinutes: -280, endsInMinutes: -180 });
    const withheld = await createExam({ startsInMinutes: -260, endsInMinutes: -160 });
    const missed = await createExam({ startsInMinutes: -240, endsInMinutes: -140 });
    const publishedAttempt = await addAttempt(
      published,
      me,
      await register(me, published),
      'SUBMITTED',
    );
    const pendingAttempt = await addAttempt(pending, me, await register(me, pending), 'SUBMITTED');
    const withheldAttempt = await addAttempt(
      withheld,
      me,
      await register(me, withheld),
      'SUBMITTED',
    );
    await register(me, missed);
    await addResult(published, me, publishedAttempt, 'PUBLISHED');
    await addResult(pending, me, pendingAttempt, 'PROVISIONAL');
    await addResult(withheld, me, withheldAttempt, 'WITHHELD');

    const items = await pastOf('past');
    const byExam = new Map(items.map((item) => [item.examId, item]));
    expect(byExam.size).toBe(4);
    expect(byExam.get(published)).toMatchObject({
      attemptId: publishedAttempt,
      score: 82,
      totalMarks: 100,
      percentage: 82,
      resultStatus: 'PUBLISHED',
      qualificationStatus: 'QUALIFIED',
      hasResult: true,
      hasScorecard: true,
    });
    for (const examId of [pending, withheld]) {
      expect(byExam.get(examId)).toMatchObject({
        score: null,
        totalMarks: null,
        percentage: null,
        resultStatus: 'PENDING',
        qualificationStatus: null,
        hasResult: false,
        hasScorecard: false,
      });
    }
    expect(byExam.get(missed)).toMatchObject({
      attemptId: null,
      resultStatus: 'NOT_ATTEMPTED',
      hasResult: false,
    });
    // Another student never sees these.
    await student('pastStranger');
    expect(await pastOf('pastStranger')).toEqual([]);
  });

  it('paginates in the database and filters by level and name', async () => {
    const me = await student('pages');
    for (const [title, level] of [
      [`Alpha ${run}`, 1],
      [`Beta ${run}`, 1],
      [`Gamma ${run}`, 2],
    ] as const) {
      const examId = await createExam({ title, level, startsInMinutes: -300, endsInMinutes: -200 });
      await addAttempt(examId, me, await register(me, examId), 'SUBMITTED');
    }
    const first = await myExams('pages', 'tab=past&limit=2&page=1');
    expect(first.past?.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(first.past?.items).toHaveLength(2);
    const second = await myExams('pages', 'tab=past&limit=2&page=2');
    expect(second.past?.items).toHaveLength(1);
    expect(
      new Set([...(first.past?.items ?? []), ...(second.past?.items ?? [])].map((i) => i.examId))
        .size,
    ).toBe(3);

    expect((await pastOf('pages', 'tab=past&level=LEVEL_2')).length).toBe(1);
    expect((await pastOf('pages', 'tab=past&level=level-1')).length).toBe(2);
    expect((await pastOf('pages', `tab=past&q=beta%20${run}`)).length).toBe(1);
    expect((await pastOf('pages', 'tab=past&q=%25')).length).toBe(0);

    const both = await myExams('pages');
    expect(both.upcoming).toBeDefined();
    expect(both.past).toBeDefined();
    expect(both.filters.levels.map((level) => level.level)).toEqual(
      expect.arrayContaining(['LEVEL_1', 'LEVEL_2']),
    );
    expect(both.filters.examCycles.length).toBeGreaterThan(0);
  });

  // --- calendar -------------------------------------------------------------------------------

  it('downloads a calendar event of an upcoming exam, with a stable id, only for the student', async () => {
    const me = await student('calendar');
    await student('calendarStranger');
    const upcoming = await createExam({
      title: 'Abacus Championship',
      startsInMinutes: 600,
      endsInMinutes: 660,
    });
    const ended = await createExam({ startsInMinutes: -120, endsInMinutes: -60 });
    await register(me, upcoming);
    await register(me, ended);

    const response = await call('calendar', 'GET', `${BASE}/${upcoming}/calendar`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/calendar/);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="level-1-abacus-championship.ics"',
    );
    expect(response.headers['cache-control']).toMatch(/no-store/);
    expect(response.body).toContain('SUMMARY:Abacus Championship - Level 1');
    expect(response.body).toMatch(/DTSTART;TZID=[^:]+:\d{8}T\d{6}/);
    const uid = /UID:(.+)\r\n/.exec(response.body)?.[1];
    expect(uid).toBeTruthy();
    const again = await call('calendar', 'GET', `${BASE}/${upcoming}/calendar`);
    expect(/UID:(.+)\r\n/.exec(again.body)?.[1]).toBe(uid);
    expect(auditEvents.some((event) => event.action === 'my-exams.calendar.downloaded')).toBe(true);

    expect((await call('calendar', 'GET', `${BASE}/${ended}/calendar`)).statusCode).toBe(409);
    expect((await call('calendarStranger', 'GET', `${BASE}/${upcoming}/calendar`)).statusCode).toBe(
      404,
    );
    expect((await call('calendar', 'GET', `${BASE}/${randomUUID()}/calendar`)).statusCode).toBe(
      404,
    );
    expect((await call('portal', 'GET', `${BASE}/${upcoming}/calendar`)).statusCode).toBe(403);
  });

  // --- start ----------------------------------------------------------------------------------

  it('never creates a second attempt when Start is sent again', async () => {
    const me = await student('starter');
    await payRegistrationFee(me);
    const examId = await createExam();
    await register(me, examId);
    expect(
      (await call('starter', 'POST', `${BASE}/${examId}/consent`, { consentAccepted: true }))
        .statusCode,
    ).toBe(200);
    const [first, second] = await Promise.all([
      call('starter', 'POST', `${BASE}/${examId}/start`, {
        consentConfirmed: true,
        clientRequestId: randomUUID(),
      }),
      call('starter', 'POST', `${BASE}/${examId}/start`, {
        consentConfirmed: true,
        clientRequestId: randomUUID(),
      }),
    ]);
    const ids = [first, second].map((response) => {
      expect([200, 201]).toContain(response.statusCode);
      return response.json<{ data: { attemptId: string } }>().data.attemptId;
    });
    expect(ids[0]).toBe(ids[1]);
    const attempts = await database.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('exam_id', '=', examId)
      .where('student_id', '=', me)
      .execute();
    expect(attempts).toHaveLength(1);
    // The page now offers Continue for that attempt.
    expect((await upcomingOf('starter'))[0]).toMatchObject({
      action: 'CONTINUE',
      attemptId: ids[0],
    });
  });
});
