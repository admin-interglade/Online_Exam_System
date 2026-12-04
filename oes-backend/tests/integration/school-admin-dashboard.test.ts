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
 * School Admin dashboard against a real PostgreSQL database. Set TEST_DATABASE_URL to enable.
 *
 * Organization A: School A1 (the caller), A2 (a peer that is ranked), A3 (one result: not
 * ranked), A4 (inactive: never compared). Organization B holds a copy of everything. Nothing
 * outside School A1 may appear in A1's school-level numbers, and no other school's identity may
 * appear anywhere.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/school-admin/dashboard';
const TZ = 'Asia/Kolkata';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PATHS = [
  '/overview',
  '/students',
  '/payments',
  '/exams',
  '/performance',
  '/top-performers',
  '/ranking',
];

interface Envelope<T> {
  data: T;
}

describe.skipIf(!url)('School Admin dashboard API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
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

  async function createCategory(organizationId: string, code: string, priority: number) {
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
        priority,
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
        code: `L${sequenceNo}-${run}`,
        name: `Level ${sequenceNo}`,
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
      grade?: number;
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
        email: `school.dash.${run}.${n}@example.com`,
        mobile: `+918${run}${n}`,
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
          school_name_other: null,
          full_name: `Student ${n}`,
          date_of_birth: '2011-05-01',
          age_at_registration: 15,
          grade: options.grade ?? 9,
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
    status: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'CLOSED',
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
        published_at: status === 'PUBLISHED' || status === 'CLOSED' ? new Date() : null,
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
    status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' = 'CONFIRMED',
  ) {
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, school_id, exam_id, student_id, status, confirmed_at)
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
    number: number,
    status = 'SUBMITTED',
  ) {
    const submitted = status === 'SUBMITTED' || status === 'AUTO_SUBMITTED';
    const { rows } = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         expires_at, submitted_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${registrationId}, ${number},
        ${status}, now() + interval '1 hour', ${submitted ? new Date() : null})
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
         percentage, outcome, status, published_at, rank)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${attemptId}, 100,
        ${percentage}, ${percentage}, ${percentage >= 50 ? 'PASS' : 'FAIL'}, ${status},
        ${status === 'PUBLISHED' ? new Date() : null}, ${status === 'PUBLISHED' ? 7 : null})
    `.execute(database.db);
  }

  /** A confirmed registration, one submitted attempt and (optionally) a published result. */
  async function sat(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    percentage?: number,
  ) {
    const registrationId = await register(organizationId, schoolId, examId, studentId);
    const attemptId = await attempt(organizationId, schoolId, examId, studentId, registrationId, 1);
    if (percentage !== undefined) {
      await result(organizationId, schoolId, examId, studentId, attemptId, percentage);
    }
    return { registrationId, attemptId };
  }

  async function payment(
    organizationId: string,
    schoolId: string,
    studentId: string,
    status: string,
    amount: string,
    createdAt: Date,
  ) {
    const paid = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(status);
    await sql`
      insert into payments
        (organization_id, school_id, student_id, purpose, amount, status, provider,
         idempotency_key, paid_at, created_at)
      values (${organizationId}, ${schoolId}, ${studentId}, 'REGISTRATION_FEE', ${amount},
        ${status}, 'mock', ${randomUUID()}, ${paid ? createdAt : null}, ${createdAt})
    `.execute(database.db);
  }

  const get = (who: string | null, path: string) =>
    app.inject({
      method: 'GET',
      url: `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
    });
  // `T` is an unchecked assertion for test readability (like InjectResponse.json).
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse) => {
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Envelope<T>>().data;
  };
  const errorCode = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      PUBLIC_SITE_TIME_ZONE: TZ,
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();

    for (const [org, key] of [
      [orgA, 'A'],
      [orgB, 'B'],
    ] as const) {
      await createTestOrganization(database.db, org);
      ids[`cat${key}1`] = await createCategory(org, `${key}1`, 1);
      ids[`cat${key}2`] = await createCategory(org, `${key}2`, 2);
      ids[`level${key}1`] = await createLevel(org, 1);
      ids[`level${key}2`] = await createLevel(org, 2);
    }
    ids.catA3 = await createCategory(orgA, 'A3', 3);
    ids.schoolA1 = await createSchool(orgA, 'School A1');
    ids.schoolA2 = await createSchool(orgA, 'School A2');
    ids.schoolA3 = await createSchool(orgA, 'School A3');
    ids.schoolA4 = await createSchool(orgA, 'School A4', false);
    ids.schoolB1 = await createSchool(orgB, 'School B1');

    const a1 = id('schoolA1');
    const a2 = id('schoolA2');
    const c1 = id('catA1');
    const c2 = id('catA2');

    principals.set('schoolAdminA1', await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: a1 }));
    principals.set('schoolAdminA2', await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: a2 }));
    principals.set('portalAdminA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    // A School Admin whose account has no school: the session gives no school scope.
    const unassigned = await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: a1 });
    principals.set('schoolAdminNoSchool', {
      ...unassigned,
      tenant: { organizationId: orgA, schoolId: null },
    });

    // School A1: 8 students. Grade 9: s1 s2 s6 s7 s8; grade 10: s3 s4 s5.
    const student = async (
      grade: number,
      categoryId: string | null,
      status?: 'ACTIVE' | 'PENDING_PAYMENT' | 'SUSPENDED',
    ) =>
      (await createUser(ROLES.STUDENT, orgA, { schoolId: a1, grade, categoryId, status })).userId;
    const s1 = await student(9, c1);
    const s2 = await student(9, c1);
    const s3 = await student(10, c1);
    const s4 = await student(10, c2);
    const s5 = await student(10, null, 'PENDING_PAYMENT');
    const s6 = await student(9, c1, 'SUSPENDED');
    const s7 = await student(9, c1);
    const s8 = await student(9, c1);
    Object.assign(ids, { s1, s2, s3, s4, s5, s6, s7, s8 });
    principals.set(
      'studentA1',
      await createUser(ROLES.STUDENT, orgA, { schoolId: a1, grade: 9, categoryId: c1 }),
    );
    // That extra student is a ninth student at A1 (grade 9, category 1, active).

    // School A2: 5 students; A3: 1; A4 (inactive): 5; B1: 1.
    const peers = async (schoolId: string, count: number) => {
      const list: string[] = [];
      for (let i = 0; i < count; i += 1) {
        list.push(
          (await createUser(ROLES.STUDENT, orgA, { schoolId, grade: 9, categoryId: c1 })).userId,
        );
      }
      return list;
    };
    const a2Students = await peers(a2, 5);
    const a3Students = await peers(id('schoolA3'), 1);
    const a4Students = await peers(id('schoolA4'), 5);
    ids.a2Student = a2Students[0] ?? '';
    const b1 = (
      await createUser(ROLES.STUDENT, orgB, {
        schoolId: id('schoolB1'),
        grade: 9,
        categoryId: id('catB1'),
      })
    ).userId;
    ids.b1Student = b1;

    // Exams of organization A.
    const l1 = id('levelA1');
    const l2 = id('levelA2');
    ids.pastL1 = await createExam(orgA, c1, l1, 'PAST1', 'CLOSED', -10 * 24, 2);
    ids.pastL2 = await createExam(orgA, c2, l2, 'PAST2', 'CLOSED', -5 * 24, 2);
    ids.oldExam = await createExam(orgA, c1, l1, 'OLD', 'CLOSED', -400 * 24, 2);
    ids.live = await createExam(orgA, c1, l1, 'LIVE', 'PUBLISHED', -1, 3);
    ids.soon = await createExam(orgA, c1, l1, 'SOON', 'SCHEDULED', 24, 2);
    ids.otherCat = await createExam(orgA, c2, l2, 'CAT2', 'PUBLISHED', 48, 2);
    ids.noStudents = await createExam(orgA, id('catA3'), l1, 'NOBODY', 'SCHEDULED', 72, 2);
    ids.draft = await createExam(orgA, c1, l1, 'DRAFT', 'DRAFT', 12, 2);
    ids.examB = await createExam(orgB, id('catB1'), id('levelB1'), 'B', 'CLOSED', -10 * 24, 2);

    // Past level-1 exam at A1: s1 90, s2 40, s7 85, s8 65 (plus a provisional 99 that must not
    // count); s3 registered but never sat; s6's registration was cancelled.
    const pastL1 = id('pastL1');
    await sat(orgA, a1, pastL1, s1, 90);
    await sat(orgA, a1, pastL1, s2, 40);
    await sat(orgA, a1, pastL1, s7, 85);
    const s8Sitting = await sat(orgA, a1, pastL1, s8, 65);
    const s8Retry = await attempt(orgA, a1, pastL1, s8, s8Sitting.registrationId, 2);
    await result(orgA, a1, pastL1, s8, s8Retry, 99, 'PROVISIONAL');
    await register(orgA, a1, pastL1, s3);
    await register(orgA, a1, pastL1, s6, 'CANCELLED');

    // Past level-2 exam: s4 failed (30) then passed (75); the best published result counts.
    const s4Sitting = await sat(orgA, a1, id('pastL2'), s4, 30);
    const s4Retry = await attempt(orgA, a1, id('pastL2'), s4, s4Sitting.registrationId, 2);
    await result(orgA, a1, id('pastL2'), s4, s4Retry, 75);

    // Old exam (400 days ago): s1 scored 100. Outside the default period.
    await sat(orgA, a1, id('oldExam'), s1, 100);

    // Live exam: s1 is sitting it now.
    const liveRegistration = await register(orgA, a1, id('live'), s1);
    await attempt(orgA, a1, id('live'), s1, liveRegistration, 1, 'IN_PROGRESS');

    // Upcoming: s1 and s3 confirmed, s2 waiting for payment.
    await register(orgA, a1, id('soon'), s1);
    await register(orgA, a1, id('soon'), s3);
    await register(orgA, a1, id('soon'), s2, 'PENDING_PAYMENT');

    // Peers: A2 averages 60 over 5 results; A3 has one 99; A4 (inactive) five 100s; B a 100.
    const peerScores = [80, 70, 60, 50, 40];
    for (const [index, studentId] of a2Students.entries()) {
      await sat(orgA, a2, pastL1, studentId, peerScores[index]);
    }
    await sat(orgA, id('schoolA3'), pastL1, a3Students[0] ?? '', 99);
    for (const studentId of a4Students) await sat(orgA, id('schoolA4'), pastL1, studentId, 100);
    await sat(orgB, id('schoolB1'), id('examB'), b1, 100);

    // Payments on 2026-01-15 (Kolkata). A2's and B's must not count for A1.
    const jan15 = new Date('2026-01-15T11:00:00+05:30');
    await payment(orgA, a1, s1, 'SUCCEEDED', '500.00', jan15);
    await payment(orgA, a1, s2, 'PENDING', '500.00', jan15);
    await payment(orgA, a1, s3, 'FAILED', '500.00', jan15);
    await payment(orgA, a1, s4, 'SUCCEEDED', '300.50', jan15);
    await payment(orgA, a1, s5, 'CREATED', '500.00', new Date('2026-01-20T11:00:00+05:30'));
    await payment(orgA, a2, a2Students[0] ?? '', 'SUCCEEDED', '999.00', jan15);
    await payment(orgB, id('schoolB1'), b1, 'SUCCEEDED', '999.00', jan15);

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

  // --- access and isolation ---------------------------------------------------------------------

  it('answers 401 without a session and 403 (audited) to every role but School Admin', async () => {
    for (const path of PATHS) {
      expect((await get(null, path)).statusCode).toBe(401);
      for (const who of ['portalAdminA', 'orgAdminA', 'studentA1']) {
        const response = await get(who, path);
        expect(response.statusCode, `${who} ${path}`).toBe(403);
        expect(errorCode(response)).toBe('FORBIDDEN');
      }
      expect((await get('schoolAdminA1', path)).statusCode).toBe(200);
    }
    await new Promise((resolve) => setImmediate(resolve));
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'auth.access.denied' &&
          event.metadata.reason === 'missing-permission school-admin-dashboard:view',
      ),
    ).toBe(true);
  });

  it('refuses a School Admin whose session has no school', async () => {
    for (const path of PATHS) {
      const response = await get('schoolAdminNoSchool', path);
      expect(response.statusCode, path).toBe(403);
    }
  });

  it('never accepts a school id from the request', async () => {
    for (const path of PATHS) {
      const response = await get('schoolAdminA1', `${path}?schoolId=${id('schoolA2')}`);
      expect(response.statusCode, path).toBe(400);
      expect(errorCode(response)).toBe('VALIDATION_FAILED');
    }
  });

  it('rejects invalid filters with standard validation errors', async () => {
    const cases = [
      '/students?grade=13',
      '/students?grade=abc',
      '/payments?categoryId=not-a-uuid',
      '/payments?from=2026-01-15',
      '/performance?from=2026-02-01&to=2026-01-01',
      '/performance?from=2024-01-01&to=2026-01-15',
      '/top-performers?limit=0',
      '/top-performers?limit=51',
      '/exams?limit=51',
      '/ranking?grade=9',
    ];
    for (const query of cases) {
      const response = await get('schoolAdminA1', query);
      expect(response.statusCode, query).toBe(400);
      expect(errorCode(response)).toBe('VALIDATION_FAILED');
    }
  });

  it('keeps every other school out of the responses', async () => {
    const others = [
      id('schoolA2'),
      id('schoolA3'),
      id('schoolA4'),
      id('schoolB1'),
      id('a2Student'),
      id('b1Student'),
      id('examB'),
      id('catB1'),
    ];
    for (const path of PATHS) {
      const body = (await get('schoolAdminA1', path)).body;
      for (const other of others) expect(body, path).not.toContain(other);
    }
    // Another organization's exam id as a filter finds nothing; it does not leak.
    const foreign = data<{ totals: { exams: number } }>(
      await get('schoolAdminA1', `/performance?examId=${id('examB')}`),
    );
    expect(foreign.totals.exams).toBe(0);
  });

  // --- widgets ------------------------------------------------------------------------------------

  it('describes the school, the default period, filter options and widget availability', async () => {
    const overview = data<{
      school: { id: string; name: string };
      timeZone: string;
      today: string;
      defaultPeriod: { from: string; to: string };
      maxRangeDays: number;
      widgets: Record<string, { available: boolean; reason: string | null; filters: string[] }>;
      filterOptions: {
        grades: number[];
        categories: { id: string }[];
        examLevels: { id: string; sequence: number }[];
        exams: { id: string }[];
      };
    }>(await get('schoolAdminA1', '/overview'));

    expect(overview.school).toMatchObject({ id: id('schoolA1'), name: `School A1 ${run}` });
    expect(overview.timeZone).toBe(TZ);
    expect(overview.defaultPeriod.to).toBe(overview.today);
    expect(overview.maxRangeDays).toBe(366);
    expect(overview.widgets.bulkUploads).toEqual({
      available: false,
      reason: 'NOT_IMPLEMENTED',
      filters: [],
    });
    expect(overview.widgets.ranking).toEqual({
      available: true,
      reason: null,
      filters: ['period', 'categoryId', 'examLevelId', 'examId'],
    });
    expect(overview.filterOptions.grades).toEqual([9, 10]);
    expect(overview.filterOptions.categories.map((c) => c.id)).toEqual([
      id('catA1'),
      id('catA2'),
      id('catA3'),
    ]);
    expect(overview.filterOptions.examLevels.map((l) => l.sequence)).toEqual([1, 2]);
    // Exams A1's students registered for; never drafts, peers-only or other organizations' exams.
    expect(new Set(overview.filterOptions.exams.map((e) => e.id))).toEqual(
      new Set([id('pastL1'), id('pastL2'), id('oldExam'), id('live'), id('soon')]),
    );
  });

  it('counts the school students by account status, grade and category, with filters', async () => {
    type Students = {
      total: number;
      byAccountStatus: { status: string; count: number }[];
      byGrade: { grade: number; count: number }[];
      byCategory: { categoryId: string; count: number }[];
      pendingCategoryReview: number;
    };
    const all = data<Students>(await get('schoolAdminA1', '/students'));
    expect(all.total).toBe(9);
    expect(all.byAccountStatus).toEqual([
      { status: 'ACTIVE', count: 7 },
      { status: 'PENDING_PAYMENT', count: 1 },
      { status: 'SUSPENDED', count: 1 },
    ]);
    expect(all.byGrade).toEqual([
      { grade: 9, count: 6 },
      { grade: 10, count: 3 },
    ]);
    expect(all.byCategory.map((row) => [row.categoryId, row.count])).toEqual([
      [id('catA1'), 7],
      [id('catA2'), 1],
      [id('catA3'), 0],
    ]);
    expect(all.pendingCategoryReview).toBe(1);

    const grade10 = data<Students>(await get('schoolAdminA1', '/students?grade=10'));
    expect(grade10.total).toBe(3);
    expect(grade10.byGrade).toEqual([{ grade: 10, count: 3 }]);
    expect(grade10.pendingCategoryReview).toBe(1);

    const category2 = data<Students>(
      await get('schoolAdminA1', `/students?categoryId=${id('catA2')}`),
    );
    expect(category2.total).toBe(1);

    // The peer school sees only its own students.
    expect(data<Students>(await get('schoolAdminA2', '/students')).total).toBe(5);
  });

  it('summarizes only the school payments, by status group and filters', async () => {
    type Payments = {
      total: number;
      byGroup: { group: string; count: number; amounts: { currency: string; amount: string }[] }[];
    };
    const summary = data<Payments>(
      await get('schoolAdminA1', '/payments?from=2026-01-15&to=2026-01-15'),
    );
    const group = (name: string) => summary.byGroup.find((row) => row.group === name);
    expect(summary.total).toBe(4);
    expect(group('PAID')).toMatchObject({
      count: 2,
      amounts: [{ currency: 'INR', amount: '800.50' }],
    });
    expect(group('PENDING')?.count).toBe(1);
    expect(group('UNSUCCESSFUL')?.count).toBe(1);

    const wider = data<Payments>(
      await get('schoolAdminA1', '/payments?from=2026-01-01&to=2026-01-31'),
    );
    expect(wider.total).toBe(5);

    const grade10 = data<Payments>(
      await get('schoolAdminA1', '/payments?from=2026-01-01&to=2026-01-31&grade=10'),
    );
    expect(grade10.total).toBe(3);
  });

  it('lists upcoming and completed exams with expected and eligible participants', async () => {
    type Exam = {
      examId: string;
      phase: string;
      expectedParticipants: number;
      pendingPayment: number;
      eligibleStudents: number;
    };
    type Exams = {
      upcoming: { total: number; items: Exam[] };
      completed: { total: number; items: Exam[] };
    };
    const exams = data<Exams>(await get('schoolAdminA1', '/exams'));

    // Active category-1 students at A1: s1 s2 s3 s7 s8 + the signed-in test student = 6.
    expect(
      exams.upcoming.items.map((e) => [
        e.examId,
        e.phase,
        e.expectedParticipants,
        e.pendingPayment,
        e.eligibleStudents,
      ]),
    ).toEqual([
      [id('live'), 'LIVE', 1, 0, 6],
      [id('soon'), 'UPCOMING', 2, 1, 6],
      [id('otherCat'), 'UPCOMING', 0, 0, 1],
    ]);
    expect(exams.upcoming.total).toBe(3);
    expect(exams.completed.items.map((e) => [e.examId, e.phase])).toEqual([
      [id('pastL2'), 'COMPLETED'],
      [id('pastL1'), 'COMPLETED'],
      [id('oldExam'), 'COMPLETED'],
    ]);
    expect(exams.completed.items[1]?.expectedParticipants).toBe(5);

    const limited = data<Exams>(await get('schoolAdminA1', '/exams?limit=1'));
    expect(limited.completed).toMatchObject({ total: 3 });
    expect(limited.completed.items).toHaveLength(1);

    const level2 = data<Exams>(await get('schoolAdminA1', `/exams?examLevelId=${id('levelA2')}`));
    expect(level2.upcoming.items.map((e) => e.examId)).toEqual([id('otherCat')]);
    expect(level2.completed.items.map((e) => e.examId)).toEqual([id('pastL2')]);
  });

  it('calculates attendance and pass rates by exam and by level', async () => {
    type Counts = {
      registered: number;
      attended: number;
      attendanceRate: number | null;
      resultsPublished: number;
      passed: number;
      passRate: number | null;
    };
    type Performance = {
      totals: Counts & { exams: number };
      byExam: (Counts & { examId: string })[];
      byLevel: (Counts & { examLevelId: string; exams: number })[];
    };
    const summary = data<Performance>(await get('schoolAdminA1', '/performance'));
    const exam = (key: string) => summary.byExam.find((row) => row.examId === id(key));

    // Started in the last 365 days: the two past exams and the live one; not the old exam.
    expect(summary.byExam.map((row) => row.examId)).toEqual([
      id('live'),
      id('pastL2'),
      id('pastL1'),
    ]);
    expect(exam('pastL1')).toMatchObject({
      registered: 5,
      attended: 4,
      attendanceRate: 80,
      resultsPublished: 4,
      passed: 3,
      passRate: 75,
    });
    expect(exam('pastL2')).toMatchObject({ registered: 1, attended: 1, passed: 1, passRate: 100 });
    // Nothing published yet: the pass rate is unknown, not 0 %.
    expect(exam('live')).toMatchObject({ attended: 1, resultsPublished: 0, passRate: null });

    expect(summary.byLevel).toEqual([
      expect.objectContaining({
        examLevelId: id('levelA1'),
        exams: 2,
        registered: 6,
        attended: 5,
        attendanceRate: 83.3,
        passRate: 75,
      }),
      expect.objectContaining({ examLevelId: id('levelA2'), exams: 1, attendanceRate: 100 }),
    ]);
    expect(summary.totals).toMatchObject({
      exams: 3,
      registered: 7,
      attended: 6,
      attendanceRate: 85.7,
      resultsPublished: 5,
      passed: 4,
      passRate: 80,
    });

    const grade10 = data<Performance>(await get('schoolAdminA1', '/performance?grade=10'));
    expect(grade10.byExam.map((row) => [row.examId, row.attendanceRate])).toEqual([
      [id('pastL2'), 100],
      [id('pastL1'), 0],
    ]);
  });

  it('ranks the school students by their best published result', async () => {
    type Top = {
      totalStudents: number;
      items: { studentId: string; schoolRank: number; percentage: number; examId: string }[];
    };
    const top = data<Top>(await get('schoolAdminA1', '/top-performers'));
    expect(top.totalStudents).toBe(5);
    expect(top.items.map((row) => [row.studentId, row.schoolRank, row.percentage])).toEqual([
      [id('s1'), 1, 90],
      [id('s7'), 2, 85],
      [id('s4'), 3, 75],
      [id('s8'), 4, 65],
      [id('s2'), 5, 40],
    ]);

    const limited = data<Top>(await get('schoolAdminA1', '/top-performers?limit=2'));
    expect(limited).toMatchObject({ totalStudents: 5 });
    expect(limited.items).toHaveLength(2);

    const level2 = data<Top>(
      await get('schoolAdminA1', `/top-performers?examLevelId=${id('levelA2')}`),
    );
    expect(level2.items.map((row) => row.studentId)).toEqual([id('s4')]);

    // A period covering only the old exam: s1's 100 there.
    const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
    const old = data<Top>(
      await get('schoolAdminA1', `/top-performers?from=${day(-405)}&to=${day(-395)}`),
    );
    expect(old.items.map((row) => [row.studentId, row.percentage])).toEqual([[id('s1'), 100]]);
  });

  it('ranks the school among active schools with aggregates only', async () => {
    type Ranking = {
      criteria: { minimumResults: number };
      school: {
        status: string;
        rank: number | null;
        averagePercentage: number | null;
        results: number;
        passRate: number | null;
      };
      rankedSchools: number;
      participatingSchools: number;
      organizationAveragePercentage: number | null;
    };
    const a1 = data<Ranking>(await get('schoolAdminA1', '/ranking'));
    // A1: 90, 40, 85, 65 (level 1) + 75 (level 2) = mean 71; 4 of 5 passed.
    expect(a1.school).toEqual({
      status: 'RANKED',
      rank: 1,
      averagePercentage: 71,
      results: 5,
      passRate: 80,
    });
    // A2 is ranked too; A3 (1 result) participates unranked; inactive A4 and org B never count.
    expect(a1.rankedSchools).toBe(2);
    expect(a1.participatingSchools).toBe(3);
    // (355 + 300 + 99) / 11
    expect(a1.organizationAveragePercentage).toBe(68.55);
    expect(a1.criteria.minimumResults).toBe(5);

    const a2 = data<Ranking>(await get('schoolAdminA2', '/ranking'));
    expect(a2.school).toMatchObject({ status: 'RANKED', rank: 2, averagePercentage: 60 });

    // Level 2 only: A1 has a single result there, too few to rank.
    const level2 = data<Ranking>(
      await get('schoolAdminA1', `/ranking?examLevelId=${id('levelA2')}`),
    );
    expect(level2.school).toMatchObject({ status: 'TOO_FEW_RESULTS', rank: null, results: 1 });
    expect(level2.rankedSchools).toBe(0);

    const empty = data<Ranking>(
      await get('schoolAdminA1', '/ranking?from=2020-01-01&to=2020-12-31'),
    );
    expect(empty.school).toMatchObject({ status: 'NO_RESULTS', averagePercentage: null });
    expect(empty.organizationAveragePercentage).toBeNull();
  });
});
