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
 * Portal Admin dashboard aggregates against a real PostgreSQL database. Set TEST_DATABASE_URL to
 * enable. Organization B holds a copy of every kind of row: none of it may appear in
 * organization A's numbers.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin/dashboard';
const TZ = 'Asia/Kolkata';

interface Envelope<T> {
  data: T;
}

describe.skipIf(!url)('Portal Admin dashboard API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;

  const ids: Record<string, string> = {};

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

  async function createUser(
    role: Role,
    organizationId: string,
    options: {
      schoolId?: string | null;
      schoolNameOther?: string;
      categoryId?: string | null;
      createdAt?: string;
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
        email: `dash.${run}.${n}@example.com`,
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
          school_id: options.schoolNameOther ? null : schoolId,
          school_name_other: options.schoolNameOther ?? null,
          full_name: `Student ${n}`,
          date_of_birth: '2012-05-01',
          age_at_registration: 14,
          grade: 8,
          gender: 'PREFER_NOT_TO_SAY',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: categoryId,
          category_status: categoryId ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: categoryId ? null : 'NO_MATCHING_CATEGORY',
          ...(options.createdAt ? { created_at: new Date(options.createdAt) } : {}),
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
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  async function createExam(
    organizationId: string,
    categoryId: string,
    levelId: string,
    code: string,
    status: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED',
    startsInHours: number,
    lengthHours: number,
  ) {
    const startsAt = new Date(Date.now() + startsInHours * 3_600_000);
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
        ends_at: new Date(startsAt.getTime() + lengthHours * 3_600_000),
        duration_minutes: 60,
        total_marks: 100,
        published_at: status === 'PUBLISHED' ? new Date() : null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function register(
    organizationId: string,
    examId: string,
    studentId: string,
    status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED',
    createdAt = new Date(),
  ) {
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at, created_at)
      values (${organizationId}, ${examId}, ${studentId}, ${status},
        ${status === 'CONFIRMED' ? new Date() : null}, ${createdAt})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function attempt(
    organizationId: string,
    examId: string,
    studentId: string,
    registrationId: string,
    number: number,
    status: string,
  ) {
    const submitted = status === 'SUBMITTED' || status === 'AUTO_SUBMITTED';
    const { rows } = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status, expires_at, submitted_at)
      values (${organizationId}, ${examId}, ${studentId}, ${registrationId}, ${number}, ${status},
        now() + interval '1 hour', ${submitted ? new Date() : null})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function payment(
    organizationId: string,
    studentId: string,
    status: string,
    amount: string,
    createdAt: Date,
  ) {
    const paid = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(status);
    await sql`
      insert into payments
        (organization_id, student_id, purpose, amount, status, provider, idempotency_key, paid_at, created_at)
      values (${organizationId}, ${studentId}, 'REGISTRATION_FEE', ${amount}, ${status}, 'mock',
        ${randomUUID()}, ${paid ? createdAt : null}, ${createdAt})
    `.execute(database.db);
  }

  async function snapshot(
    organizationId: string,
    attemptId: string,
    flags: string[],
    reviewStatus: 'PENDING' | 'CLEARED' | 'FLAGGED',
    capturedAt = new Date(),
  ) {
    await sql`
      insert into proctoring_snapshots
        (organization_id, attempt_id, captured_at, storage_key, content_type, size_bytes, sha256,
         flags, review_status, reviewed_at, retention_until)
      values (${organizationId}, ${attemptId}, ${capturedAt}, ${`snap/${randomUUID()}.jpg`},
        'image/jpeg', 1024, ${'a'.repeat(64)}, ${flags}::text[], ${reviewStatus},
        ${reviewStatus === 'PENDING' ? null : new Date()}, now() + interval '30 days')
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
    expect(response.statusCode).toBe(200);
    return response.json<Envelope<T>>().data;
  };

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
      ids[`school${key}1`] = await createSchool(org, `School ${key}1`);
      ids[`school${key}2`] = await createSchool(org, `School ${key}2`);
      ids[`school${key}3`] = await createSchool(org, `School ${key}3`, false);
      ids[`cat${key}1`] = await createCategory(org, `${key}1`, 1);
      ids[`cat${key}2`] = await createCategory(org, `${key}2`, 2);
      const level = await database.db
        .insertInto('exam_levels')
        .values({ organization_id: org, code: `L1-${run}`, name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow();
      ids[`level${key}`] = level.id;
    }

    principals.set('portalAdminA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    principals.set(
      'schoolAdminA1',
      await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: ids.schoolA1 ?? null }),
    );

    // Organization A students: 3 at School A1 (2 in cat 1, 1 pending review), 1 at School A2
    // (cat 1), 1 at an unlisted school (cat 1). One registered on 2026-01-15 (Kolkata).
    const a1 = { schoolId: ids.schoolA1 ?? null };
    const s1 = await createUser(ROLES.STUDENT, orgA, { ...a1, categoryId: ids.catA1 ?? null });
    const s2 = await createUser(ROLES.STUDENT, orgA, {
      ...a1,
      categoryId: ids.catA1 ?? null,
      createdAt: '2026-01-15T10:00:00+05:30',
      status: 'PENDING_PAYMENT',
    });
    const s3 = await createUser(ROLES.STUDENT, orgA, a1);
    const s4 = await createUser(ROLES.STUDENT, orgA, {
      schoolId: ids.schoolA2 ?? null,
      categoryId: ids.catA1 ?? null,
    });
    const s5 = await createUser(ROLES.STUDENT, orgA, {
      schoolNameOther: 'Somewhere Else School',
      categoryId: ids.catA1 ?? null,
    });
    principals.set('studentA1', s1);

    // Organization B: one of everything, which must never show up for A.
    const sb = await createUser(ROLES.STUDENT, orgB, {
      schoolId: ids.schoolB1 ?? null,
      categoryId: ids.catB1 ?? null,
    });

    // Exams: A has one live, two upcoming (scheduled + published), one draft; B has one live.
    const liveA = await createExam(
      orgA,
      ids.catA1 ?? '',
      ids.levelA ?? '',
      'LIVE',
      'PUBLISHED',
      -1,
      3,
    );
    ids.liveA = liveA;
    ids.soonA = await createExam(
      orgA,
      ids.catA1 ?? '',
      ids.levelA ?? '',
      'SOON',
      'SCHEDULED',
      24,
      2,
    );
    ids.laterA = await createExam(
      orgA,
      ids.catA2 ?? '',
      ids.levelA ?? '',
      'LATER',
      'PUBLISHED',
      48,
      2,
    );
    await createExam(orgA, ids.catA1 ?? '', ids.levelA ?? '', 'DRAFT', 'DRAFT', 12, 2);
    const liveB = await createExam(
      orgB,
      ids.catB1 ?? '',
      ids.levelB ?? '',
      'LIVEB',
      'PUBLISHED',
      -1,
      3,
    );

    // Registrations for the live exam: 3 confirmed, 1 cancelled (created 2026-01-15), 1 pending.
    const r1 = await register(orgA, liveA, s1.userId, 'CONFIRMED');
    const r2 = await register(orgA, liveA, s2.userId, 'CONFIRMED');
    const r3 = await register(orgA, liveA, s3.userId, 'CONFIRMED');
    await register(orgA, liveA, s4.userId, 'CANCELLED', new Date('2026-01-15T12:00:00+05:30'));
    await register(orgA, ids.soonA, s5.userId, 'PENDING_PAYMENT');
    const rb = await register(orgB, liveB, sb.userId, 'CONFIRMED');

    // Attempts: s1 submitted once then in progress; s2 in progress; s3 disqualified.
    const at1 = await attempt(orgA, liveA, s1.userId, r1, 1, 'SUBMITTED');
    await attempt(orgA, liveA, s1.userId, r1, 2, 'IN_PROGRESS');
    const at2 = await attempt(orgA, liveA, s2.userId, r2, 1, 'IN_PROGRESS');
    await attempt(orgA, liveA, s3.userId, r3, 1, 'DISQUALIFIED');
    const atB = await attempt(orgB, liveB, sb.userId, rb, 1, 'IN_PROGRESS');

    // Proctoring: 2 pending flags on at1, 1 on at2; a pending unflagged, a cleared and a
    // reviewed-as-violation snapshot do not count; B's pending flag does not count.
    await snapshot(orgA, at1, ['NO_FACE'], 'PENDING', new Date('2026-11-01T09:00:00Z'));
    await snapshot(orgA, at1, ['MULTIPLE_FACES', 'NO_FACE'], 'PENDING');
    await snapshot(orgA, at2, ['NO_FACE'], 'PENDING');
    await snapshot(orgA, at2, [], 'PENDING');
    await snapshot(orgA, at2, ['NO_FACE'], 'CLEARED');
    await snapshot(orgA, at2, ['NO_FACE'], 'FLAGGED');
    await snapshot(orgB, atB, ['NO_FACE'], 'PENDING');

    // Payments on 2026-01-15 (Kolkata) plus one outside the range and one for B.
    const jan15 = new Date('2026-01-15T11:00:00+05:30');
    await payment(orgA, s1.userId, 'SUCCEEDED', '500.00', jan15);
    await payment(orgA, s2.userId, 'PARTIALLY_REFUNDED', '500.50', jan15);
    await payment(orgA, s3.userId, 'PENDING', '500.00', jan15);
    await payment(orgA, s3.userId, 'CREATED', '500.00', jan15);
    await payment(orgA, s4.userId, 'FAILED', '500.00', jan15);
    await payment(orgA, s5.userId, 'SUCCEEDED', '500.00', new Date('2026-01-16T00:30:00+05:30'));
    await payment(orgB, sb.userId, 'SUCCEEDED', '999.00', jan15);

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

  it('answers 401 without a session and 403 (audited) to every role but Portal Admin', async () => {
    for (const path of [
      '/overview',
      '/students',
      '/registrations',
      '/payments',
      '/exams',
      '/proctoring',
    ]) {
      expect((await get(null, path)).statusCode).toBe(401);
      for (const who of ['orgAdminA', 'schoolAdminA1', 'studentA1']) {
        const response = await get(who, path);
        expect(response.statusCode).toBe(403);
        expect(response.json<{ error: { code: string } }>().error.code).toBe('FORBIDDEN');
      }
      expect((await get('portalAdminA', path)).statusCode).toBe(200);
    }
    await new Promise((resolve) => setImmediate(resolve));
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'auth.access.denied' &&
          event.metadata.reason === 'missing-permission portal-admin-dashboard:view',
      ),
    ).toBe(true);
  });

  it('describes reporting days and marks bulk uploads and system alerts as unavailable', async () => {
    const overview = data<{
      timeZone: string;
      today: { from: string; to: string };
      currentWeek: { from: string; to: string };
      maxRangeDays: number;
      widgets: Record<
        string,
        { available: boolean; reason: string | null; supportsDateRange: boolean }
      >;
    }>(await get('portalAdminA', '/overview'));
    expect(overview.timeZone).toBe(TZ);
    expect(overview.today.from).toBe(overview.today.to);
    expect(overview.currentWeek.to).toBe(overview.today.to);
    expect(overview.maxRangeDays).toBe(366);
    expect(overview.widgets.registrations).toEqual({
      available: true,
      reason: null,
      supportsDateRange: true,
    });
    expect(overview.widgets.bulkUploads).toEqual({
      available: false,
      reason: 'NOT_IMPLEMENTED',
      supportsDateRange: false,
    });
    expect(overview.widgets.systemAlerts?.available).toBe(false);
  });

  it('counts schools and students by category and school, only in the caller organization', async () => {
    const summary = data<{
      schools: { total: number; active: number };
      students: {
        total: number;
        pendingCategoryReview: number;
        atUnlistedSchool: number;
        byAccountStatus: { status: string; count: number }[];
      };
      byCategory: { categoryId: string; count: number }[];
      bySchool: {
        items: { schoolId: string; count: number }[];
        remainingSchools: number;
        remainingStudents: number;
      };
    }>(await get('portalAdminA', '/students?schoolLimit=2'));

    expect(summary.schools).toEqual({ total: 3, active: 2 });
    expect(summary.students).toMatchObject({
      total: 5,
      pendingCategoryReview: 1,
      atUnlistedSchool: 1,
    });
    expect(summary.students.byAccountStatus).toEqual([
      { status: 'ACTIVE', count: 4 },
      { status: 'PENDING_PAYMENT', count: 1 },
    ]);
    // Categories in priority order, the empty one included; their sum + pending = total.
    expect(summary.byCategory.map((row) => [row.categoryId, row.count])).toEqual([
      [ids.catA1, 4],
      [ids.catA2, 0],
    ]);
    expect(summary.bySchool.items.map((row) => [row.schoolId, row.count])).toEqual([
      [ids.schoolA1, 3],
      [ids.schoolA2, 1],
    ]);
    expect(summary.bySchool).toMatchObject({ remainingSchools: 1, remainingStudents: 0 });

    expect((await get('portalAdminA', '/students?schoolLimit=0')).statusCode).toBe(400);
    expect((await get('portalAdminA', '/students?schoolLimit=51')).statusCode).toBe(400);
  });

  it('counts registrations today, this week and in a range, with a zero-filled daily series', async () => {
    const summary = data<{
      today: { from: string };
      range: { from: string; to: string };
      studentRegistrations: { today: number; currentWeek: number; inRange: number };
      examRegistrations: {
        today: number;
        currentWeek: number;
        inRange: number;
        inRangeByStatus: { status: string; count: number }[];
      };
      daily: { date: string; studentRegistrations: number; examRegistrations: number }[];
    }>(await get('portalAdminA', '/registrations?from=2026-01-14&to=2026-01-16'));

    // Four students and four enrolments were created now; one of each on 2026-01-15.
    expect(summary.studentRegistrations.today).toBe(4);
    expect(summary.studentRegistrations.currentWeek).toBe(4);
    expect(summary.examRegistrations.today).toBe(4);
    expect(summary.range).toEqual({ from: '2026-01-14', to: '2026-01-16' });
    expect(summary.studentRegistrations.inRange).toBe(1);
    expect(summary.examRegistrations.inRange).toBe(1);
    expect(summary.examRegistrations.inRangeByStatus).toEqual([
      { status: 'PENDING_PAYMENT', count: 0 },
      { status: 'CONFIRMED', count: 0 },
      { status: 'CANCELLED', count: 1 },
    ]);
    expect(summary.daily).toEqual([
      { date: '2026-01-14', studentRegistrations: 0, examRegistrations: 0 },
      { date: '2026-01-15', studentRegistrations: 1, examRegistrations: 1 },
      { date: '2026-01-16', studentRegistrations: 0, examRegistrations: 0 },
    ]);

    // Without dates the range is the current week.
    const week = data<{ range: { to: string }; today: { from: string } }>(
      await get('portalAdminA', '/registrations'),
    );
    expect(week.range.to).toBe(week.today.from);
  });

  it('rejects invalid date ranges with standard validation errors', async () => {
    const cases = [
      '?from=2026-01-15',
      '?from=2026-01-16&to=2026-01-15',
      '?from=2025-01-01&to=2026-01-15',
      '?from=15-01-2026&to=2026-01-16',
      '?from=2026-02-30&to=2026-03-01',
      '?from=2026-01-15&to=2026-01-16&status=PAID',
    ];
    for (const query of cases) {
      for (const path of ['/registrations', '/payments']) {
        const response = await get('portalAdminA', `${path}${query}`);
        expect(response.statusCode, `${path}${query}`).toBe(400);
        expect(response.json<{ error: { code: string } }>().error.code).toBe('VALIDATION_FAILED');
      }
    }
  });

  it('groups payments by the schema statuses with exact amounts, by creation day', async () => {
    const summary = data<{
      total: number;
      byStatus: {
        status: string;
        group: string;
        count: number;
        amounts: { currency: string; amount: string }[];
      }[];
      byGroup: {
        group: string;
        statuses: string[];
        count: number;
        amounts: { currency: string; amount: string }[];
      }[];
    }>(await get('portalAdminA', '/payments?from=2026-01-15&to=2026-01-15'));

    expect(summary.total).toBe(5);
    expect(summary.byStatus.find((row) => row.status === 'REFUNDED')).toEqual({
      status: 'REFUNDED',
      group: 'REFUNDED',
      count: 0,
      amounts: [],
    });
    const group = (name: string) => summary.byGroup.find((row) => row.group === name);
    expect(group('PAID')).toEqual({
      group: 'PAID',
      statuses: ['SUCCEEDED', 'PARTIALLY_REFUNDED'],
      count: 2,
      amounts: [{ currency: 'INR', amount: '1000.50' }],
    });
    expect(group('PENDING')).toMatchObject({ statuses: ['CREATED', 'PENDING'], count: 2 });
    expect(group('UNSUCCESSFUL')?.count).toBe(1);
    expect(summary.byGroup.reduce((sum, row) => sum + row.count, 0)).toBe(summary.total);

    const twoDays = data<{ total: number }>(
      await get('portalAdminA', '/payments?from=2026-01-15&to=2026-01-16'),
    );
    expect(twoDays.total).toBe(6);
  });

  it('lists live and upcoming exams with enrolment and attempt counts, drafts excluded', async () => {
    const summary = data<{
      live: {
        total: number;
        items: { id: string; confirmedRegistrations: number; attempts: Record<string, number> }[];
      };
      upcoming: { total: number; items: { id: string; status: string }[] };
    }>(await get('portalAdminA', '/exams?limit=1'));

    expect(summary.live.total).toBe(1);
    expect(summary.live.items[0]).toMatchObject({
      id: ids.liveA,
      confirmedRegistrations: 3,
      attempts: { total: 4, inProgress: 2, submitted: 1, abandoned: 0, disqualified: 1 },
    });
    expect(summary.upcoming.total).toBe(2);
    expect(summary.upcoming.items).toHaveLength(1);
    expect(summary.upcoming.items[0]).toMatchObject({ id: ids.soonA, status: 'SCHEDULED' });

    expect((await get('portalAdminA', '/exams?limit=100')).statusCode).toBe(400);
  });

  it('counts only flagged snapshots still waiting for review', async () => {
    expect(data(await get('portalAdminA', '/proctoring'))).toMatchObject({
      pendingReview: 3,
      attemptsAffected: 2,
      examsAffected: 1,
      oldestPendingAt: '2026-11-01T09:00:00.000Z',
    });
  });
});
