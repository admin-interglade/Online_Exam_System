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
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Organization Admin dashboard (ADR 0015) against PostgreSQL. Set TEST_DATABASE_URL to enable.
 *
 * Organization A: schools Green (A1), Lake (A2), Zeta (A4) active, Old (A3) inactive, plus one
 * student at an unlisted school. Exams: E1 (level 1, closed), E2 (level 2, live), E3 (scheduled,
 * not started). Organization B mirrors a little of everything; none of it may appear.
 *
 * | School | Students            | E1 results (published)  | E2                          |
 * | ------ | ------------------- | ----------------------- | --------------------------- |
 * | A1     | 5 sat, s7, s8 unpaid | 90 80 70 60 40          | s7 sat, provisional result  |
 * | A2     | 5 sat, 1 absent, 1 suspended | 50 ×5          | the absent one (no attempt) |
 * | A3     | 5 sat (inactive school) | 100 ×5              |                             |
 * | A4     | 5 sat               | 50 ×5                   |                             |
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/organization-admin';
const TZ = 'Asia/Kolkata';
const HOUR = 3_600_000;
const WIDGET_PATHS = [
  '/dashboard/overview',
  '/dashboard/summary',
  '/dashboard/registrations',
  '/dashboard/exam-performance',
  '/dashboard/top-schools',
  '/dashboard/proctoring',
];

interface Envelope<T> {
  data: T;
}

interface Participation {
  registered: number;
  appeared: number;
  absent: number;
  resultsPublished: number;
  resultsPending: number;
  passed: number;
  failed: number;
  participationRate: number | null;
  passRate: number | null;
}

interface Stage {
  stage: string;
  count: number;
  fromPrevious: { denominatorStage: string; denominator: number; rate: number | null } | null;
  fromRegistered: { denominator: number; rate: number | null } | null;
}

describe.skipIf(!url)('Organization Admin dashboard API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome: string }[];
  let sequence = 0;

  const id = (key: string) => ids[key] ?? '';

  async function createSchool(organizationId: string, name: string, isActive = true) {
    const row = await database.db
      .insertInto('schools')
      .values({ organization_id: organizationId, name: `${name} ${run}`, is_active: isActive })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createCategory(organizationId: string, code: string) {
    const row = await database.db
      .insertInto('student_categories')
      .values({
        organization_id: organizationId,
        code: `${code}-${run}`,
        name: `Category ${code}`,
        min_age: 5,
        max_age: 18,
        min_grade: 1,
        max_grade: 12,
        priority: 1,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createLevel(organizationId: string, sequenceNo: number) {
    const row = await database.db
      .insertInto('exam_levels')
      .values({
        organization_id: organizationId,
        code: `L${String(sequenceNo)}-${run}`,
        name: `Level ${String(sequenceNo)}`,
        sequence: sequenceNo,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createUser(
    role: Role,
    organizationId: string,
    options: {
      schoolId?: string | null;
      categoryId?: string | null;
      status?: 'ACTIVE' | 'PENDING_PAYMENT' | 'SUSPENDED';
    } = {},
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const schoolId = options.schoolId ?? null;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: role === ROLES.SCHOOL_ADMIN || role === ROLES.STUDENT ? schoolId : null,
        email: `org.dash.${run}.${n}@example.com`,
        mobile: `+917${run}${n}`,
        password_hash: 'scrypt$unused',
        status: options.status ?? 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    if (role === ROLES.STUDENT) {
      const categoryId = options.categoryId ?? null;
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: organizationId,
          school_id: schoolId,
          school_name_other: schoolId ? null : 'Somewhere Else School',
          full_name: `Student ${n}`,
          date_of_birth: '2011-05-01',
          age_at_registration: 15,
          grade: 9,
          gender: 'PREFER_NOT_TO_SAY',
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
      tenant:
        role === ROLES.STUDENT
          ? null
          : { organizationId, schoolId: role === ROLES.SCHOOL_ADMIN ? schoolId : null },
      expiresAt: new Date(Date.now() + HOUR),
    };
  }

  async function createExam(
    organizationId: string,
    categoryId: string,
    levelId: string,
    code: string,
    status: 'SCHEDULED' | 'PUBLISHED' | 'CLOSED',
    startsInHours: number,
    lengthHours: number,
  ) {
    const startsAt = new Date(Date.now() + startsInHours * HOUR);
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: organizationId,
        category_id: categoryId,
        exam_level_id: levelId,
        code: `${code}-${run}`,
        title: `Exam ${code}`,
        status,
        starts_at: startsAt,
        ends_at: new Date(startsAt.getTime() + lengthHours * HOUR),
        duration_minutes: 60,
        total_marks: 100,
        pass_marks: 50,
        published_at: status === 'SCHEDULED' ? null : new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function register(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    status: 'PENDING_PAYMENT' | 'CONFIRMED' = 'CONFIRMED',
  ) {
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations
        (organization_id, school_id, exam_id, student_id, status, confirmed_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${status},
        ${status === 'CONFIRMED' ? new Date() : null})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function attempt(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    registrationId: string,
  ) {
    const { rows } = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         expires_at, submitted_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${registrationId}, 1,
        'SUBMITTED', now() + interval '1 hour', now())
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function result(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    attemptId: string,
    percentage: number,
    status: 'PUBLISHED' | 'PROVISIONAL' = 'PUBLISHED',
  ) {
    await sql`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status, published_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${attemptId}, 100,
        ${percentage}, ${percentage}, ${percentage >= 50 ? 'PASS' : 'FAIL'}, ${status},
        ${status === 'PUBLISHED' ? new Date() : null})
    `.execute(database.db);
  }

  async function payRegistrationFee(organizationId: string, schoolId: string, studentId: string) {
    await sql`
      insert into payments
        (organization_id, school_id, student_id, purpose, amount, status, provider,
         idempotency_key, paid_at)
      values (${organizationId}, ${schoolId}, ${studentId}, 'REGISTRATION_FEE', '500.00',
        'SUCCEEDED', 'mock', ${randomUUID()}, now())
    `.execute(database.db);
  }

  /** A paid student of `schoolId` who sat `examId` (optionally with a result). */
  async function satStudent(
    organizationId: string,
    schoolId: string,
    categoryId: string,
    examId: string,
    percentage?: number,
    resultStatus: 'PUBLISHED' | 'PROVISIONAL' = 'PUBLISHED',
  ) {
    const student = await createUser(ROLES.STUDENT, organizationId, { schoolId, categoryId });
    await payRegistrationFee(organizationId, schoolId, student.userId);
    const registrationId = await register(organizationId, schoolId, examId, student.userId);
    const attemptId = await attempt(
      organizationId,
      schoolId,
      examId,
      student.userId,
      registrationId,
    );
    if (percentage !== undefined) {
      await result(
        organizationId,
        schoolId,
        examId,
        student.userId,
        attemptId,
        percentage,
        resultStatus,
      );
    }
    return { studentId: student.userId, attemptId };
  }

  async function event(organizationId: string, attemptId: string, type: string, severity: string) {
    await sql`
      insert into proctoring_events
        (organization_id, attempt_id, event_type, severity, occurred_at, retention_until)
      values (${organizationId}, ${attemptId}, ${type}, ${severity}, now(),
        now() + interval '30 days')
    `.execute(database.db);
  }

  async function snapshot(
    organizationId: string,
    attemptId: string,
    flags: string[],
    reviewStatus: 'PENDING' | 'CLEARED',
  ) {
    await sql`
      insert into proctoring_snapshots
        (organization_id, attempt_id, captured_at, storage_key, content_type, size_bytes, sha256,
         flags, review_status, reviewed_at, retention_until)
      values (${organizationId}, ${attemptId}, now(), ${`snap/${randomUUID()}.jpg`}, 'image/jpeg',
        100, ${'a'.repeat(64)}, ${flags}::text[], ${reviewStatus},
        ${reviewStatus === 'PENDING' ? null : new Date()}, now() + interval '30 days')
    `.execute(database.db);
  }

  const get = (who: string | null, path: string) =>
    app.inject({
      method: 'GET',
      url: `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse) => {
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) =>
    response.json<{ error: { code: string; details?: { field: string }[] } }>().error;

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      PUBLIC_SITE_TIME_ZONE: TZ,
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();

    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);
    ids.cat = await createCategory(orgA, 'J');
    ids.catEmpty = await createCategory(orgA, 'K');
    ids.catB = await createCategory(orgB, 'B');
    ids.level1 = await createLevel(orgA, 1);
    ids.level2 = await createLevel(orgA, 2);
    ids.levelB = await createLevel(orgB, 1);
    ids.a1 = await createSchool(orgA, 'Green');
    ids.a2 = await createSchool(orgA, 'Lake');
    ids.a3 = await createSchool(orgA, 'Old', false);
    ids.a4 = await createSchool(orgA, 'Zeta');
    ids.b1 = await createSchool(orgB, 'Other');

    const cat = id('cat');
    ids.e1 = await createExam(orgA, cat, id('level1'), 'E1', 'CLOSED', -48, 2);
    ids.e2 = await createExam(orgA, cat, id('level2'), 'E2', 'PUBLISHED', -24, 48);
    ids.e3 = await createExam(orgA, cat, id('level1'), 'E3', 'SCHEDULED', 48, 2);
    ids.eB = await createExam(orgB, id('catB'), id('levelB'), 'EB', 'CLOSED', -48, 2);

    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    principals.set('orgAdminB', await createUser(ROLES.ORGANIZATION_ADMIN, orgB));
    principals.set('portalAdminA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set(
      'schoolAdminA1',
      await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a1') }),
    );
    principals.set('studentA', await createUser(ROLES.STUDENT, orgA, { schoolId: id('a1') }));
    // That student is part of the data set too: an unpaid ACTIVE student of A1 without category.

    // School A1: five results on E1, s7 sat E2 with a provisional result, s8 never paid.
    const a1 = id('a1');
    const a1Students = [];
    for (const percentage of [90, 80, 70, 60, 40]) {
      a1Students.push(await satStudent(orgA, a1, cat, id('e1'), percentage));
    }
    await satStudent(orgA, a1, cat, id('e2'), 99, 'PROVISIONAL');
    // s8: pending payment, a pending registration for E1, and (oddly) an attempt: not "appeared".
    const s8 = await createUser(ROLES.STUDENT, orgA, {
      schoolId: a1,
      categoryId: cat,
      status: 'PENDING_PAYMENT',
    });
    const s8Registration = await register(orgA, a1, id('e1'), s8.userId, 'PENDING_PAYMENT');
    await attempt(orgA, a1, id('e1'), s8.userId, s8Registration);
    // A registration for an exam that has not started yet never counts.
    await register(orgA, a1, id('e3'), a1Students[0]?.studentId ?? '');

    // School A2: five results of 50, one paid student absent from E2, one suspended student.
    const a2 = id('a2');
    const a2Students = [];
    for (let i = 0; i < 5; i += 1) a2Students.push(await satStudent(orgA, a2, cat, id('e1'), 50));
    const absent = await createUser(ROLES.STUDENT, orgA, { schoolId: a2, categoryId: cat });
    await payRegistrationFee(orgA, a2, absent.userId);
    await register(orgA, a2, id('e2'), absent.userId);
    await createUser(ROLES.STUDENT, orgA, { schoolId: a2, categoryId: cat, status: 'SUSPENDED' });

    // School A3 (inactive): five results of 100. School A4: five results of 50.
    for (let i = 0; i < 5; i += 1) await satStudent(orgA, id('a3'), cat, id('e1'), 100);
    for (let i = 0; i < 5; i += 1) await satStudent(orgA, id('a4'), cat, id('e1'), 50);
    // A student who typed a school name (no school), paid nothing.
    await createUser(ROLES.STUDENT, orgA, { categoryId: cat });

    // Proctoring: A1 one attempt with INFO + WARNING + CRITICAL and a pending flagged snapshot;
    // A2 one attempt with two WARNING tab switches and a cleared flagged snapshot; an unflagged
    // snapshot that is not a review.
    const a1Attempt = a1Students[0]?.attemptId ?? '';
    const a2Attempt = a2Students[0]?.attemptId ?? '';
    await event(orgA, a1Attempt, 'WINDOW_BLUR', 'INFO');
    await event(orgA, a1Attempt, 'NO_FACE', 'WARNING');
    await event(orgA, a1Attempt, 'MULTIPLE_FACES', 'CRITICAL');
    await event(orgA, a2Attempt, 'TAB_SWITCH', 'WARNING');
    await event(orgA, a2Attempt, 'TAB_SWITCH', 'WARNING');
    await snapshot(orgA, a1Attempt, ['NO_FACE'], 'PENDING');
    await snapshot(orgA, a2Attempt, ['TAB_SWITCH'], 'CLEARED');
    await snapshot(orgA, a2Attempt, [], 'PENDING');

    // Organization B: one student with a result and a critical incident.
    const bStudent = await satStudent(orgB, id('b1'), id('catB'), id('eB'), 95);
    await event(orgB, bStudent.attemptId, 'MULTIPLE_FACES', 'CRITICAL');

    const built = await buildTestApp({
      env,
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

  // --- access -------------------------------------------------------------------------------------

  it('answers 401 without a session and 403 (audited) to every role but Organization Admin', async () => {
    const paths = [...WIDGET_PATHS, `/schools/${id('a1')}/dashboard`];
    for (const path of paths) {
      expect((await get(null, path)).statusCode, path).toBe(401);
      for (const who of ['portalAdminA', 'schoolAdminA1', 'studentA']) {
        expect((await get(who, path)).statusCode, `${who} ${path}`).toBe(403);
      }
      expect((await get('orgAdminA', path)).statusCode, path).toBe(200);
    }
    await new Promise((resolve) => setImmediate(resolve));
    expect(
      auditEvents.filter(
        (event) => event.action === 'auth.access.denied' && event.outcome === 'denied',
      ).length,
    ).toBeGreaterThanOrEqual(paths.length * 3);
  });

  it('rejects unknown parameters, bad periods and ids from another organization', async () => {
    const field = async (path: string) => {
      const response = await get('orgAdminA', path);
      expect(response.statusCode, path).toBe(400);
      return errorOf(response).details?.[0]?.field;
    };
    await field('/dashboard/overview?organizationId=x');
    await field('/dashboard/summary?from=2026-01-01');
    await field(`/dashboard/top-schools?schoolId=${id('a1')}`);
    expect(await field('/dashboard/registrations?from=2026-01-01')).toBe('to');
    expect(await field('/dashboard/registrations?from=2026-02-01&to=2026-01-01')).toBe('to');
    expect(await field('/dashboard/registrations?from=2024-01-01&to=2026-01-01')).toBe('to');
    expect(await field(`/dashboard/exam-performance?schoolId=${id('b1')}`)).toBe('schoolId');
    expect(await field(`/dashboard/summary?categoryId=${id('catB')}`)).toBe('categoryId');
    expect(await field(`/dashboard/proctoring?examLevelId=${id('levelB')}`)).toBe('examLevelId');
    expect(await field(`/dashboard/exam-performance?examId=${id('eB')}`)).toBe('examId');
    expect(
      await field(`/dashboard/exam-performance?examId=${id('e2')}&examLevelId=${id('level1')}`),
    ).toBe('examId');
    expect(await field('/dashboard/top-schools?metric=popularity')).toBe('query.metric');
  });

  // --- overview and summary -----------------------------------------------------------------------

  it('describes the organization, filters (no exam cycle) and options of its own only', async () => {
    const overview = data<{
      organization: { id: string };
      defaultPeriod: { from: string; to: string };
      filters: { examCycle: { available: boolean; reason: string } };
      widgets: Record<string, { available: boolean; filters: string[] }>;
      filterOptions: { schools: { id: string }[]; exams: { id: string }[] };
    }>(await get('orgAdminA', '/dashboard/overview'));
    expect(overview.organization.id).toBe(orgA);
    expect(overview.filters.examCycle).toEqual({ available: false, reason: 'NOT_IMPLEMENTED' });
    expect(overview.widgets.topSchools?.filters).not.toContain('schoolId');
    expect(overview.filterOptions.schools.map((s) => s.id).sort()).toEqual(
      [id('a1'), id('a2'), id('a3'), id('a4')].sort(),
    );
    expect(overview.filterOptions.exams.map((e) => e.id)).not.toContain(id('eB'));
  });

  it('counts schools and students by status, per school, without counting anyone twice', async () => {
    const summary = data<{
      schools: { total: number; active: number; inactive: number };
      students: {
        total: number;
        active: number;
        pendingPayment: number;
        inactive: number;
        atUnlistedSchool: number;
      };
      bySchool: { schoolId: string; total: number; active: number; inactive: number }[];
    }>(await get('orgAdminA', '/dashboard/summary'));
    expect(summary.schools).toEqual({ total: 4, active: 3, inactive: 1 });
    // A1 8 (incl. the signed-in student) + A2 7 + A3 5 + A4 5 + 1 unlisted = 26.
    expect(summary.students).toMatchObject({
      total: 26,
      active: 24,
      pendingPayment: 1,
      inactive: 1,
      atUnlistedSchool: 1,
    });
    const bySchool = new Map(summary.bySchool.map((row) => [row.schoolId, row]));
    expect(bySchool.get(id('a1'))?.total).toBe(8);
    expect(bySchool.get(id('a2'))).toMatchObject({ total: 7, active: 6, inactive: 1 });
    expect(summary.bySchool.reduce((sum, row) => sum + row.total, 0)).toBe(
      summary.students.total - summary.students.atUnlistedSchool,
    );

    const oneSchool = data<typeof summary>(
      await get('orgAdminA', `/dashboard/summary?schoolId=${id('a2')}`),
    );
    expect(oneSchool.schools.total).toBe(1);
    expect(oneSchool.students.total).toBe(7);
    // The category filter drops the uncategorised signed-in student; an empty category shows 0.
    expect(
      data<typeof summary>(await get('orgAdminA', `/dashboard/summary?categoryId=${id('cat')}`))
        .students.total,
    ).toBe(25);
    expect(
      data<typeof summary>(
        await get('orgAdminA', `/dashboard/summary?categoryId=${id('catEmpty')}`),
      ).students.total,
    ).toBe(0);

    const other = data<typeof summary>(await get('orgAdminB', '/dashboard/summary'));
    expect(other.schools.total).toBe(1);
    expect(other.students.total).toBe(1);
  });

  // --- funnel ------------------------------------------------------------------------------------

  it('builds a nested registration funnel with named denominators and a trend', async () => {
    const result = data<{
      funnel: Stage[];
      trend: { granularity: string; points: { periodStart: string; registered: number }[] };
    }>(await get('orgAdminA', '/dashboard/registrations'));
    const counts = Object.fromEntries(result.funnel.map((stage) => [stage.stage, stage.count]));
    // Paid: 6 (A1) + 6 (A2) + 5 + 5 = 22. Appeared: paid and attempted = 21 (A2's absent one
    // did not; s8 attempted but never paid). Qualified: published PASS = 4 + 5 + 5 + 5 = 19.
    expect(counts).toEqual({ REGISTERED: 26, PAID: 22, APPEARED: 21, QUALIFIED: 19 });
    const appeared = result.funnel.find((stage) => stage.stage === 'APPEARED');
    expect(appeared?.fromPrevious).toEqual({
      denominatorStage: 'PAID',
      denominator: 22,
      rate: 95.5,
    });
    expect(appeared?.fromRegistered).toMatchObject({ denominator: 26, rate: 80.8 });
    expect(result.funnel[0]?.fromPrevious).toBeNull();
    expect(result.trend.granularity).toBe('WEEK');
    expect(result.trend.points.reduce((sum, point) => sum + point.registered, 0)).toBe(26);

    const a1 = data<{ funnel: Stage[] }>(
      await get('orgAdminA', `/dashboard/registrations?schoolId=${id('a1')}`),
    );
    expect(a1.funnel.map((stage) => stage.count)).toEqual([8, 6, 6, 4]);

    // An exam filter narrows "appeared" and "qualified" to that exam.
    const e2 = data<{ funnel: Stage[] }>(
      await get('orgAdminA', `/dashboard/registrations?examId=${id('e2')}`),
    );
    expect(e2.funnel.map((stage) => stage.count)).toEqual([26, 22, 1, 0]);

    // A period without registrations: zeros, and rates are "no data", never 0 %.
    const empty = data<{ funnel: Stage[]; trend: { granularity: string; points: unknown[] } }>(
      await get('orgAdminA', '/dashboard/registrations?from=2025-01-01&to=2025-01-31'),
    );
    expect(empty.funnel.every((stage) => stage.count === 0)).toBe(true);
    expect(empty.funnel[1]?.fromPrevious?.rate).toBeNull();
    expect(empty.trend.granularity).toBe('DAY');
    expect(empty.trend.points).toHaveLength(31);
  });

  // --- exam performance -------------------------------------------------------------------------

  it('reports participation and pass rates by exam, level and school', async () => {
    const result = data<{
      totals: Participation & { exams: number };
      byLevel: (Participation & { examLevelId: string })[];
      byExam: (Participation & { examId: string })[];
      bySchool: (Participation & { schoolId: string })[];
    }>(await get('orgAdminA', '/dashboard/exam-performance'));
    // E3 has not started; s8's pending registration does not count.
    expect(result.totals).toMatchObject({
      exams: 2,
      registered: 22,
      appeared: 21,
      absent: 1,
      resultsPublished: 20,
      resultsPending: 1,
      passed: 19,
      failed: 1,
      participationRate: 95.5,
      passRate: 95,
    });
    const level2 = result.byLevel.find((row) => row.examLevelId === id('level2'));
    expect(level2).toMatchObject({ registered: 2, appeared: 1, passRate: null });
    expect(result.byExam.map((row) => row.examId)).toEqual([id('e2'), id('e1')]);
    const bySchool = new Map(result.bySchool.map((row) => [row.schoolId, row]));
    expect(bySchool.get(id('a1'))).toMatchObject({ registered: 6, appeared: 6, passed: 4 });
    expect(bySchool.get(id('a2'))).toMatchObject({ registered: 6, appeared: 5, absent: 1 });

    const a2Level2 = data<{ totals: Participation }>(
      await get(
        'orgAdminA',
        `/dashboard/exam-performance?schoolId=${id('a2')}&examLevelId=${id('level2')}`,
      ),
    );
    expect(a2Level2.totals).toMatchObject({ registered: 1, appeared: 0, participationRate: 0 });
  });

  // --- top schools ------------------------------------------------------------------------------

  it('ranks active schools by performance or participation, sharing tied ranks', async () => {
    type Top = {
      criteria: { metric: string; tieRule: string };
      rankedSchools: number;
      participatingSchools: number;
      organizationAveragePercentage: number | null;
      items: { rank: number; schoolId: string; averagePercentage: number | null }[];
    };
    const performance = data<Top>(await get('orgAdminA', '/dashboard/top-schools'));
    expect(performance.criteria).toMatchObject({ metric: 'performance', tieRule: 'SHARED_RANK' });
    // A3 is inactive and never compared, though its students scored 100.
    expect(performance.items.map((row) => [row.schoolId, row.rank, row.averagePercentage])).toEqual(
      [
        [id('a1'), 1, 68],
        [id('a2'), 2, 50],
        [id('a4'), 2, 50],
      ],
    );
    expect(performance).toMatchObject({
      rankedSchools: 3,
      participatingSchools: 3,
      organizationAveragePercentage: 56,
    });

    const participation = data<Top>(
      await get('orgAdminA', '/dashboard/top-schools?metric=participation&limit=2'),
    );
    // A1 (6 of 6) and A4 (5 of 5) share rank 1; A2 (5 of 6) is third; the limit keeps two.
    expect(participation.items.map((row) => [row.schoolId, row.rank])).toEqual([
      [id('a1'), 1],
      [id('a4'), 1],
    ]);
    expect(participation.rankedSchools).toBe(3);

    // Level 2 alone: nobody has five results, so nobody is ranked by performance.
    const level2 = data<Top>(
      await get('orgAdminA', `/dashboard/top-schools?examLevelId=${id('level2')}`),
    );
    expect(level2.items).toEqual([]);
    expect(level2.participatingSchools).toBe(2);
  });

  // --- proctoring -------------------------------------------------------------------------------

  it('summarises proctoring incidents and reviews without student data', async () => {
    const response = await get('orgAdminA', '/dashboard/proctoring');
    const result = data<{
      totals: {
        incidents: number;
        bySeverity: { severity: string; count: number }[];
        attemptsWithIncidents: number;
        reviews: { total: number; pending: number; reviewed: number };
      };
      byEventType: { eventType: string; incidents: number }[];
      bySchool: { schoolId: string; incidents: number; critical: number; pendingReviews: number }[];
    }>(response);
    expect(result.totals).toMatchObject({
      incidents: 4,
      attemptsWithIncidents: 2,
      reviews: { total: 2, pending: 1, reviewed: 1 },
    });
    expect(result.totals.bySeverity).toEqual([
      { severity: 'INFO', count: 1 },
      { severity: 'WARNING', count: 3 },
      { severity: 'CRITICAL', count: 1 },
    ]);
    expect(result.byEventType[0]).toEqual({ eventType: 'TAB_SWITCH', incidents: 2 });
    expect(
      result.bySchool.map((row) => [row.schoolId, row.incidents, row.critical, row.pendingReviews]),
    ).toEqual([
      [id('a1'), 2, 1, 1],
      [id('a2'), 2, 0, 0],
    ]);
    expect(response.body).not.toMatch(/Student \d|@example\.com/);

    const a2 = data<{ totals: { incidents: number } }>(
      await get('orgAdminA', `/dashboard/proctoring?schoolId=${id('a2')}`),
    );
    expect(a2.totals.incidents).toBe(2);
    const b = data<{ totals: { incidents: number } }>(
      await get('orgAdminB', '/dashboard/proctoring'),
    );
    expect(b.totals.incidents).toBe(1);
  });

  // --- drill-down -------------------------------------------------------------------------------

  it('shows one school of the organization and 404s for any other', async () => {
    const school = data<{
      school: { id: string; isActive: boolean };
      students: { total: number; pendingPayment: number };
      registrations: { funnel: Stage[] };
      payments: { byGroup: { group: string; count: number; amounts: { amount: string }[] }[] };
      performance: { totals: Participation; averagePercentage: number | null };
      proctoring: { incidents: number; reviews: { pending: number } };
    }>(await get('orgAdminA', `/schools/${id('a1')}/dashboard`));
    expect(school.school).toMatchObject({ id: id('a1'), isActive: true });
    expect(school.students).toMatchObject({ total: 8, pendingPayment: 1 });
    expect(school.registrations.funnel.map((stage) => stage.count)).toEqual([8, 6, 6, 4]);
    const paid = school.payments.byGroup.find((group) => group.group === 'PAID');
    expect(paid).toMatchObject({ count: 6, amounts: [{ currency: 'INR', amount: '3000.00' }] });
    expect(school.performance.totals).toMatchObject({ registered: 6, passed: 4 });
    expect(school.performance.averagePercentage).toBe(68);
    expect(school.proctoring).toMatchObject({ incidents: 2, reviews: { pending: 1 } });

    const filtered = data<{ performance: { totals: Participation } }>(
      await get('orgAdminA', `/schools/${id('a1')}/dashboard?examLevelId=${id('level2')}`),
    );
    expect(filtered.performance.totals.registered).toBe(1);

    expect((await get('orgAdminA', `/schools/${id('b1')}/dashboard`)).statusCode).toBe(404);
    expect((await get('orgAdminA', `/schools/${randomUUID()}/dashboard`)).statusCode).toBe(404);
    expect((await get('orgAdminA', '/schools/not-a-uuid/dashboard')).statusCode).toBe(400);
    expect(
      (await get('orgAdminA', `/schools/${id('a1')}/dashboard?schoolId=${id('a2')}`)).statusCode,
    ).toBe(400);
    expect((await get('orgAdminB', `/schools/${id('b1')}/dashboard`)).statusCode).toBe(200);
  });
});
