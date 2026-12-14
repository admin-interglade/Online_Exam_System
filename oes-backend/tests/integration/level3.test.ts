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
} from '../helpers/test-app.js';

/**
 * Level 3, the in-person exam (docs/level3-api.md) against PostgreSQL: shortlist generation from
 * finalized Level 2 results, venues and slots, capacity under concurrency, allocation, attendance
 * confirmation, admit cards and their QR verification, and school isolation. Set
 * TEST_DATABASE_URL to enable. Students carry no tenant.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const ADMIN = '/api/v1/admin/exams/level-3';
const STUDENT = '/api/v1/student/exams/level-3';
const PUBLIC = '/api/v1/exams/level-3';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}

const dayOffset = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!url)('Level 3 (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let appAudit: { action: string; metadata?: Record<string, unknown> }[] = [];
  let sequence = 0;
  let category: string;
  const levels: Record<1 | 2 | 3, string> = { 1: '', 2: '', 3: '' };
  const schools: { a: string; b: string } = { a: '', b: '' };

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
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(
    role: Role,
    options: { organizationId?: string; schoolId?: string | null } = {},
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const organizationId = options.organizationId ?? orgA;
    const schoolId = options.schoolId ?? null;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `l3.${run}.${n}@example.com`,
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
          school_id: schoolId,
          school_name_other: schoolId ? null : 'Other School',
          full_name: `Level3 Student ${n}`,
          date_of_birth: '2012-05-01',
          age_at_registration: 14,
          grade: 8,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address Pune',
          category_id: category,
          category_status: 'ASSIGNED',
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  async function student(name: string, schoolId: string | null = schools.a): Promise<string> {
    const principal = await createUser(ROLES.STUDENT, { schoolId });
    principals.set(name, principal);
    return principal.userId;
  }

  async function createExam(level: 2 | 3, options: { status?: string } = {}): Promise<string> {
    sequence += 1;
    const status = options.status ?? 'PUBLISHED';
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: levels[level],
        code: `L3-${run}-${String(sequence)}`,
        title: `Level ${String(level)} exam ${String(sequence)}`,
        status: status as 'PUBLISHED',
        starts_at: new Date(Date.now() + (level === 3 ? 20 * 24 * 60 : -900) * MINUTE),
        ends_at: new Date(Date.now() + (level === 3 ? 21 * 24 * 60 : -800) * MINUTE),
        duration_minutes: 60,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: false,
        template_version_id: null,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** A finished Level 2 result with its stored evaluation and ranking. */
  async function level2Result(
    examId: string,
    studentId: string,
    options: {
      score: number;
      rank: number;
      qualified?: boolean;
      status?: 'PUBLISHED' | 'PROVISIONAL';
    },
  ): Promise<string> {
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${studentId}, 'CONFIRMED', now()) returning id`.execute(
      database.db,
    );
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${orgA}, ${examId}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1, 'SUBMITTED',
        ${new Date(Date.now() - 850 * MINUTE)}, ${new Date(Date.now() - 800 * MINUTE)},
        ${new Date(Date.now() - 810 * MINUTE)}) returning id`.execute(database.db);
    const attemptId = attempt.rows[0]?.id ?? '';
    const qualified = options.qualified ?? true;
    const status = options.status ?? 'PUBLISHED';
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${orgA}, ${examId}, ${studentId}, ${attemptId}, 100, ${options.score},
        ${options.score}, ${qualified ? 'PASS' : 'FAIL'}, ${status}, now(),
        ${status === 'PUBLISHED' ? new Date() : null})`.execute(database.db);
    const evaluation = await sql<{ id: string }>`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${orgA}, ${attemptId}, ${examId}, ${studentId}, ${category}, 1, 1, 'COMPLETED', true,
        100, ${options.score}, ${options.score}, ${qualified ? 'PASS' : 'FAIL'},
        ${qualified ? 'QUALIFIED' : 'NOT_QUALIFIED'}, 'Level 3') returning id`.execute(database.db);
    await sql`
      insert into exam_rankings (evaluation_id, exam_id, overall_rank, overall_total, percentile)
      values (${evaluation.rows[0]?.id ?? ''}, ${examId}, ${options.rank}, 100, 50)`.execute(
      database.db,
    );
    return attemptId;
  }

  async function createVenue(
    examId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<string> {
    return data<{ id: string }>(
      await call('portal', 'POST', `${ADMIN}/venues`, {
        examId,
        name: `Venue ${String((sequence += 1))}`,
        address: 'Main Road',
        city: 'Pune',
        state: 'Maharashtra',
        pincode: '411001',
        capacity: 50,
        ...overrides,
      }),
      201,
    ).id;
  }

  async function createSlot(
    venueId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<string> {
    return data<{ id: string }>(
      await call('portal', 'POST', `${ADMIN}/venues/${venueId}/slots`, {
        examDate: dayOffset(20),
        reportingTime: '08:30',
        startTime: '09:00',
        endTime: '11:00',
        capacity: 10,
        ...overrides,
      }),
      201,
    ).id;
  }

  interface Scenario {
    level2: string;
    level3: string;
    ids: Record<string, string>;
  }

  /** Level 2 (published results) and Level 3 exams with students s1..s6 ranked 1..6, x unqualified. */
  async function scenario(): Promise<Scenario> {
    const level2 = await createExam(2, { status: 'CLOSED' });
    const level3 = await createExam(3);
    const ids: Record<string, string> = {};
    const scores = [95, 90, 85, 80, 72, 60];
    for (let index = 0; index < scores.length; index += 1) {
      const name = `s${String(index + 1)}${String(sequence)}`;
      // s1 to s3 belong to school A, s4 to s6 to school B.
      const id = await student(name, index < 3 ? schools.a : schools.b);
      ids[`s${String(index + 1)}`] = id;
      principals.set(`s${String(index + 1)}:${level3}`, principals.get(name) as Principal);
      await level2Result(level2, id, { score: scores[index] ?? 0, rank: index + 1 });
    }
    const failed = await student(`x${String(sequence)}`, schools.a);
    ids.x = failed;
    await level2Result(level2, failed, { score: 30, rank: 7, qualified: false });
    return { level2, level3, ids };
  }

  const generate = (s: Scenario, criteria: Record<string, unknown>) =>
    call('portal', 'POST', `${ADMIN}/shortlist/generate`, {
      level3ExamId: s.level3,
      level2ExamId: s.level2,
      criteria,
    });

  /** Signs a student in under `name`. */
  const as = (s: Scenario, key: string): string => {
    const name = `s${key}:${s.level3}`;
    return name;
  };

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(
      (await import('../helpers/test-app.js')).testConfig(env),
      pino({ level: 'silent' }),
    );
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `L3-${run}`,
          name: `L3 ${run}`,
          min_age: 9,
          max_age: 16,
          min_grade: 4,
          max_grade: 10,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const newLevel = async (code: string, order: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: orgA, code, name: code, sequence: order })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    levels[1] = await newLevel('Level 1', 1);
    levels[2] = await newLevel('Level 2', 2);
    levels[3] = await newLevel('Level 3', 3);
    const newSchool = async (name: string, city: string, state: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({
            organization_id: orgA,
            name: `${name} ${run}`,
            code: `S${name}${run}`.toUpperCase().slice(0, 20),
            city,
            state,
            address: 'School road',
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    schools.a = await newSchool('Alpha', 'Pune', 'Maharashtra');
    schools.b = await newSchool('Beta', 'Delhi', 'Delhi');
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    principals.set('schoolAdminA', await createUser(ROLES.SCHOOL_ADMIN, { schoolId: schools.a }));
    principals.set('schoolAdminB', await createUser(ROLES.SCHOOL_ADMIN, { schoolId: schools.b }));
    principals.set('portalOther', await createUser(ROLES.PORTAL_ADMIN, { organizationId: orgB }));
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
    appAudit = built.auditSink.events;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- shortlist ---------------------------------------------------------------------------------

  it('refuses generation until the Level 2 results are published', async () => {
    const level2 = await createExam(2, { status: 'CLOSED' });
    const level3 = await createExam(3);
    const pending = await student('pending');
    await level2Result(level2, pending, { score: 90, rank: 1, status: 'PROVISIONAL' });
    const response = await generate({ level2, level3, ids: {} }, { minimumScore: 70 });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response).code).toBe('LEVEL2_NOT_PUBLISHED');
  });

  it('checks the caller and the exams', async () => {
    const s = await scenario();
    const body = { level3ExamId: s.level3, level2ExamId: s.level2, criteria: {} };
    expect((await call(null, 'POST', `${ADMIN}/shortlist/generate`, body)).statusCode).toBe(401);
    expect(
      (await call('schoolAdminA', 'POST', `${ADMIN}/shortlist/generate`, body)).statusCode,
    ).toBe(403);
    expect((await call(as(s, '1'), 'POST', `${ADMIN}/shortlist/generate`, body)).statusCode).toBe(
      403,
    );
    expect(
      (await call('portalOther', 'POST', `${ADMIN}/shortlist/generate`, body)).statusCode,
    ).toBe(404);
    // A Level 2 exam is not a Level 3 exam.
    const wrong = await call('portal', 'POST', `${ADMIN}/shortlist/generate`, {
      ...body,
      level3ExamId: s.level2,
    });
    expect(wrong.statusCode).toBe(400);
  });

  it('shortlists only qualified students by score and rank, idempotently and audited', async () => {
    const s = await scenario();
    const first = data<Record<string, number | boolean>>(
      await generate(s, { minimumScore: 70, maximumRank: 4 }),
    );
    expect(first).toMatchObject({
      totalCandidates: 7,
      qualified: 6,
      shortlisted: 4,
      notShortlisted: 3,
      criteriaVersion: 1,
      unchanged: false,
    });
    const rows = await sql<{ student_id: string; shortlist_status: string }>`
      select student_id, shortlist_status from level3_shortlists where exam_id = ${s.level3}`.execute(
      database.db,
    );
    const shortlisted = rows.rows.filter((row) => row.shortlist_status === 'SHORTLISTED');
    expect(shortlisted.map((row) => row.student_id).sort()).toEqual(
      [s.ids.s1, s.ids.s2, s.ids.s3, s.ids.s4].sort(),
    );
    expect(rows.rows.find((row) => row.student_id === s.ids.x)?.shortlist_status).toBe(
      'NOT_SHORTLISTED',
    );
    // Level 3 eligibility exists for exactly the shortlisted students.
    const eligibilities = await sql<{ student_id: string }>`
      select student_id from exam_level_eligibilities where target_exam_id = ${s.level3}`.execute(
      database.db,
    );
    expect(eligibilities.rows).toHaveLength(4);

    // The same criteria again change nothing.
    const again = data<Record<string, number | boolean>>(
      await generate(s, { maximumRank: 4, minimumScore: 70 }),
    );
    expect(again).toMatchObject({ unchanged: true, criteriaVersion: 1, shortlisted: 4 });
    expect(
      (await sql`select 1 from level3_shortlists where exam_id = ${s.level3}`.execute(database.db))
        .rows,
    ).toHaveLength(7);

    // New criteria: a new version, and the rows follow.
    const wider = data<Record<string, number | boolean>>(await generate(s, { minimumScore: 60 }));
    expect(wider).toMatchObject({ shortlisted: 6, criteriaVersion: 2, unchanged: false });
    expect(appAudit.some((event) => event.action === 'level3.shortlist.generated')).toBe(true);
  });

  it('applies a category cut-off in place of the general limits', async () => {
    const s = await scenario();
    const result = data<{ shortlisted: number }>(
      await generate(s, {
        minimumScore: 90,
        categoryCutoffs: [{ categoryId: category, minimumScore: 80 }],
      }),
    );
    expect(result.shortlisted).toBe(4);
  });

  it('lists the shortlist with a summary, and confines a school administrator to their school', async () => {
    const s = await scenario();
    data(await generate(s, { minimumScore: 70 }));
    const all = data<{
      summary: Record<string, number>;
      items: { schoolId: string; level2Rank: number; shortlistStatus: string }[];
      pagination: { totalItems: number };
    }>(await call('portal', 'GET', `${ADMIN}/shortlist?examId=${s.level3}`));
    expect(all.summary).toMatchObject({
      level2Candidates: 7,
      qualified: 6,
      shortlisted: 5,
      notShortlisted: 2,
      pending: 0,
    });
    expect(all.items[0]?.level2Rank).toBe(1);
    expect(all.pagination.totalItems).toBe(7);

    const mine = data<{ items: { schoolId: string }[] }>(
      await call('schoolAdminA', 'GET', `${ADMIN}/shortlist?examId=${s.level3}`),
    );
    expect(mine.items.length).toBe(4);
    expect(mine.items.every((item) => item.schoolId === schools.a)).toBe(true);
    const filtered = data<{ items: unknown[] }>(
      await call(
        'portal',
        'GET',
        `${ADMIN}/shortlist?examId=${s.level3}&status=SHORTLISTED&search=Level3`,
      ),
    );
    expect(filtered.items).toHaveLength(5);
    // A school administrator cannot change anything.
    expect(
      (await call('schoolAdminA', 'POST', `${ADMIN}/shortlist/publish`, { examId: s.level3 }))
        .statusCode,
    ).toBe(403);
  });

  it('publishes the shortlist once and tells each student their own state', async () => {
    const s = await scenario();
    const before = data<{ eligible: boolean; reason?: string }>(
      await call(as(s, '1'), 'GET', `${STUDENT}/allocation`),
    );
    expect(before).toMatchObject({ eligible: false, reason: 'SHORTLIST_NOT_PUBLISHED' });
    data(await generate(s, { maximumRank: 3 }));
    expect(
      (await call('portal', 'POST', `${ADMIN}/shortlist/publish`, { examId: s.level3 })).statusCode,
    ).toBe(200);
    const second = data<{ notified: number }>(
      await call('portal', 'POST', `${ADMIN}/shortlist/publish`, { examId: s.level3 }),
    );
    expect(second.notified).toBe(0);
    const notifications = await sql<{ n: string }>`
      select count(*) as n from notifications
      where user_id = ${s.ids.s1 ?? ''} and title like 'You are shortlisted%'`.execute(database.db);
    expect(Number(notifications.rows[0]?.n)).toBe(1);

    const shortlisted = data<{ eligible: boolean; shortlisted: boolean; allocation: unknown }>(
      await call(as(s, '1'), 'GET', `${STUDENT}/allocation`),
    );
    expect(shortlisted).toMatchObject({ eligible: true, shortlisted: true, allocation: null });
    const dropped = data<{ eligible: boolean; reason?: string }>(
      await call(as(s, '5'), 'GET', `${STUDENT}/allocation`),
    );
    expect(dropped).toMatchObject({ eligible: false, reason: 'NOT_SHORTLISTED' });
  });

  // --- venues and slots --------------------------------------------------------------------------

  it('validates venues and slots', async () => {
    const s = await scenario();
    const bad = await call('portal', 'POST', `${ADMIN}/venues`, {
      examId: s.level3,
      name: 'X',
      address: 'A',
      city: 'C',
      state: 'S',
      pincode: '411001',
      capacity: 0,
    });
    expect(bad.statusCode).toBe(400);
    const venue = await createVenue(s.level3, { capacity: 20 });
    const slot = async (extra: Record<string, unknown>) =>
      call('portal', 'POST', `${ADMIN}/venues/${venue}/slots`, {
        examDate: dayOffset(21),
        reportingTime: '08:30',
        startTime: '09:00',
        endTime: '11:00',
        capacity: 10,
        ...extra,
      });
    expect((await slot({ endTime: '08:00' })).statusCode).toBe(400);
    expect((await slot({ reportingTime: '09:30' })).statusCode).toBe(400);
    expect((await slot({ capacity: 25 })).statusCode).toBe(400);
    data(await slot({}), 201);
    const overlap = await slot({ startTime: '10:00', endTime: '12:00' });
    expect(overlap.statusCode).toBe(409);
    expect(errorOf(overlap).code).toBe('SLOT_OVERLAP');
    data(await slot({ startTime: '11:00', endTime: '13:00', reportingTime: '10:30' }), 201);
    const slots = data<{ id: string }[]>(
      await call('portal', 'GET', `${ADMIN}/venues/${venue}/slots`),
    );
    expect(slots).toHaveLength(2);
  });

  it('keeps capacity, history and deletion rules for venues in use', async () => {
    const s = await scenario();
    data(await generate(s, { maximumRank: 3 }));
    const venue = await createVenue(s.level3, { capacity: 10 });
    const slot = await createSlot(venue, { capacity: 5 });
    for (const key of ['s1', 's2', 's3']) {
      data(
        await call('portal', 'POST', `${ADMIN}/allocations`, {
          examId: s.level3,
          studentId: s.ids[key],
          venueId: venue,
          slotId: slot,
        }),
        201,
      );
    }
    const listed = data<{ id: string; allocatedCount: number; availableCapacity: number }[]>(
      await call('portal', 'GET', `${ADMIN}/venues?examId=${s.level3}`),
    );
    expect(listed.find((item) => item.id === venue)).toMatchObject({
      allocatedCount: 3,
      availableCapacity: 7,
    });
    const shrink = await call('portal', 'PUT', `${ADMIN}/venues/${venue}`, { capacity: 2 });
    expect(shrink.statusCode).toBe(409);
    expect(errorOf(shrink).code).toBe('CAPACITY_BELOW_ALLOCATED');
    const shrinkSlot = await call('portal', 'PUT', `${ADMIN}/venues/${venue}/slots/${slot}`, {
      capacity: 2,
    });
    expect(errorOf(shrinkSlot).code).toBe('CAPACITY_BELOW_ALLOCATED');
    const remove = await call('portal', 'DELETE', `${ADMIN}/venues/${venue}`);
    expect(errorOf(remove).code).toBe('VENUE_HAS_ALLOCATIONS');
    expect(
      errorOf(await call('portal', 'DELETE', `${ADMIN}/venues/${venue}/slots/${slot}`)).code,
    ).toBe('SLOT_HAS_ASSIGNMENTS');
    // Deactivating keeps the history and refuses new allocations.
    data(await call('portal', 'PUT', `${ADMIN}/venues/${venue}`, { status: 'INACTIVE' }));
    const refused = await call('portal', 'POST', `${ADMIN}/allocations`, {
      examId: s.level3,
      studentId: s.ids.s1,
      venueId: venue,
      slotId: slot,
    });
    expect(refused.statusCode).toBe(409);
    // A venue without allocations can be deleted.
    const empty = await createVenue(s.level3);
    data(await call('portal', 'DELETE', `${ADMIN}/venues/${empty}`));
  });

  // --- allocation --------------------------------------------------------------------------------

  it('allocates one student once, only when shortlisted, with a unique roll number', async () => {
    const s = await scenario();
    data(await generate(s, { maximumRank: 3 }));
    const venue = await createVenue(s.level3);
    const slot = await createSlot(venue);
    const body = (studentId: string | undefined) => ({
      examId: s.level3,
      studentId,
      venueId: venue,
      slotId: slot,
    });
    const notShortlisted = await call('portal', 'POST', `${ADMIN}/allocations`, body(s.ids.s5));
    expect(notShortlisted.statusCode).toBe(403);
    const first = data<{ rollNumber: string }>(
      await call('portal', 'POST', `${ADMIN}/allocations`, body(s.ids.s1)),
      201,
    );
    expect(first.rollNumber).toMatch(/^L3-\d{5}$/);
    const twice = await call('portal', 'POST', `${ADMIN}/allocations`, body(s.ids.s1));
    expect(twice.statusCode).toBe(409);
    expect(errorOf(twice).code).toBe('ALREADY_ASSIGNED');
    const second = data<{ rollNumber: string }>(
      await call('portal', 'POST', `${ADMIN}/allocations`, body(s.ids.s2)),
      201,
    );
    expect(second.rollNumber).not.toBe(first.rollNumber);
    const wrongSlot = await createVenue(s.level3);
    const mismatch = await call('portal', 'POST', `${ADMIN}/allocations`, {
      ...body(s.ids.s3),
      venueId: wrongSlot,
    });
    expect(mismatch.statusCode).toBe(400);
  });

  it('never exceeds a slot capacity under concurrent allocations', async () => {
    const s = await scenario();
    data(await generate(s, { minimumScore: 60 }));
    const venue = await createVenue(s.level3, { capacity: 20 });
    const slot = await createSlot(venue, { capacity: 3 });
    const keys = ['s1', 's2', 's3', 's4', 's5', 's6'];
    const responses = await Promise.all(
      keys.map((key) =>
        call('portal', 'POST', `${ADMIN}/allocations`, {
          examId: s.level3,
          studentId: s.ids[key],
          venueId: venue,
          slotId: slot,
        }),
      ),
    );
    const created = responses.filter((response) => response.statusCode === 201);
    const full = responses.filter((response) => response.statusCode === 409);
    expect(created).toHaveLength(3);
    expect(full).toHaveLength(3);
    expect(full.every((response) => errorOf(response).code === 'SLOT_FULL')).toBe(true);
    const count = await sql<{ n: string }>`
      select count(*) as n from level3_allocations where slot_id = ${slot}
        and allocation_status = 'ACTIVE'`.execute(database.db);
    expect(Number(count.rows[0]?.n)).toBe(3);
    // The same student asked twice at once still gets one allocation.
    const other = await createSlot(venue, {
      startTime: '12:00',
      endTime: '13:00',
      reportingTime: '11:30',
    });
    const twin = await Promise.all(
      [1, 2].map(() =>
        call('portal', 'POST', `${ADMIN}/allocations`, {
          examId: s.level3,
          studentId: s.ids.s6,
          venueId: venue,
          slotId: other,
        }),
      ),
    );
    expect(twin.filter((response) => response.statusCode === 201)).toHaveLength(1);
  });

  it('allocates automatically by strategy, idempotently', async () => {
    const s = await scenario();
    data(await generate(s, { minimumScore: 60 }));
    const pune = await createVenue(s.level3, { city: 'Pune', capacity: 10 });
    const delhi = await createVenue(s.level3, { city: 'Delhi', state: 'Delhi', capacity: 10 });
    await createSlot(pune, { capacity: 10 });
    const delhiSlot = await createSlot(delhi, { capacity: 2 });
    const result = data<{ allocated: number; pendingAllocation: number; failed: number }>(
      await call('portal', 'POST', `${ADMIN}/allocations/auto`, {
        examId: s.level3,
        allocationStrategy: 'LOCATION',
        studentIds: [],
        venueIds: [],
      }),
    );
    // School A (Pune): 3 students -> Pune. School B (Delhi): 3 students, Delhi holds 2, the third
    // stays pending (no far-away venue is forced on a student).
    expect(result).toMatchObject({ allocated: 5, pendingAllocation: 1, failed: 0 });
    const inDelhi = await sql<{ n: string }>`
      select count(*) as n from level3_allocations where slot_id = ${delhiSlot}`.execute(
      database.db,
    );
    expect(Number(inDelhi.rows[0]?.n)).toBe(2);
    const again = data<{ allocated: number; pendingAllocation: number }>(
      await call('portal', 'POST', `${ADMIN}/allocations/auto`, {
        examId: s.level3,
        allocationStrategy: 'BALANCED',
        studentIds: [],
        venueIds: [],
      }),
    );
    // The pending student is placed by the balanced strategy; nobody is allocated twice.
    expect(again.allocated).toBe(1);
    const rolls = await sql<{ roll_number: string }>`
      select roll_number from level3_allocations where exam_id = ${s.level3}`.execute(database.db);
    expect(new Set(rolls.rows.map((row) => row.roll_number)).size).toBe(rolls.rows.length);
    const none = data<{ allocated: number }>(
      await call('portal', 'POST', `${ADMIN}/allocations/auto`, {
        examId: s.level3,
        allocationStrategy: 'CAPACITY',
        studentIds: [],
        venueIds: [],
      }),
    );
    expect(none.allocated).toBe(0);
  });

  it('reallocates with a history, keeps the roll number and resets the confirmation', async () => {
    const s = await scenario();
    data(await generate(s, { maximumRank: 3 }));
    const venue = await createVenue(s.level3);
    const slotA = await createSlot(venue, { capacity: 1 });
    const slotB = await createSlot(venue, {
      startTime: '12:00',
      endTime: '13:00',
      reportingTime: '11:30',
      capacity: 1,
    });
    data(await call('portal', 'POST', `${ADMIN}/shortlist/publish`, { examId: s.level3 }));
    const created = data<{ id: string; rollNumber: string }>(
      await call('portal', 'POST', `${ADMIN}/allocations`, {
        examId: s.level3,
        studentId: s.ids.s1,
        venueId: venue,
        slotId: slotA,
      }),
      201,
    );
    data(
      await call(as(s, '1'), 'POST', `${STUDENT}/attendance-confirmation`, {
        allocationId: created.id,
        confirmed: true,
      }),
    );
    const blocker = data<{ id: string }>(
      await call('portal', 'POST', `${ADMIN}/allocations`, {
        examId: s.level3,
        studentId: s.ids.s2,
        venueId: venue,
        slotId: slotB,
      }),
      201,
    );
    const full = await call('portal', 'PUT', `${ADMIN}/allocations/${created.id}`, {
      venueId: venue,
      slotId: slotB,
      reason: 'Move to the afternoon',
    });
    expect(errorOf(full).code).toBe('SLOT_FULL');
    data(
      await call('portal', 'DELETE', `${ADMIN}/allocations/${blocker.id}`, {
        reason: 'Student withdrew',
      }),
    );
    const moved = data<{ rollNumber: string; slotId: string; attendanceStatus: string }>(
      await call('portal', 'PUT', `${ADMIN}/allocations/${created.id}`, {
        venueId: venue,
        slotId: slotB,
        reason: 'Move to the afternoon',
      }),
    );
    expect(moved).toMatchObject({
      rollNumber: created.rollNumber,
      slotId: slotB,
      attendanceStatus: 'PENDING',
    });
    const history = data<{ action: string; reason: string | null }[]>(
      await call('portal', 'GET', `${ADMIN}/allocations/${created.id}/history`),
    );
    expect(history.map((row) => row.action)).toEqual(['ALLOCATED', 'REALLOCATED']);
    expect(history[1]?.reason).toBe('Move to the afternoon');
    const noReason = await call('portal', 'PUT', `${ADMIN}/allocations/${created.id}`, {
      venueId: venue,
      slotId: slotA,
      reason: '',
    });
    expect(noReason.statusCode).toBe(400);
  });

  // --- attendance and admit cards --------------------------------------------------------------

  /** A published shortlist with s1 and s2 allocated, ready for attendance and admit cards. */
  async function allocated() {
    const s = await scenario();
    data(await generate(s, { maximumRank: 3 }));
    data(await call('portal', 'POST', `${ADMIN}/shortlist/publish`, { examId: s.level3 }));
    const venue = await createVenue(s.level3, { name: 'ABC Public School' });
    const slot = await createSlot(venue, { capacity: 5 });
    const alloc: Record<string, string> = {};
    for (const key of ['s1', 's2']) {
      alloc[key] = data<{ id: string }>(
        await call('portal', 'POST', `${ADMIN}/allocations`, {
          examId: s.level3,
          studentId: s.ids[key],
          venueId: venue,
          slotId: slot,
        }),
        201,
      ).id;
    }
    return { s, venue, slot, alloc };
  }

  it('shows the student their allocation and records the attendance confirmation', async () => {
    const { s, alloc } = await allocated();
    const view = data<{
      eligible: boolean;
      allocation: { venueName: string; rollNumber: string } | null;
      attendanceStatus: string;
      confirmation: { open: boolean };
      admitCardStatus: string;
    }>(await call(as(s, '1'), 'GET', `${STUDENT}/allocation`));
    expect(view).toMatchObject({
      eligible: true,
      attendanceStatus: 'PENDING',
      admitCardStatus: 'NOT_AVAILABLE',
    });
    expect(view.allocation?.venueName).toBe('ABC Public School');
    expect(view.confirmation.open).toBe(true);

    // Someone else's allocation is a 404, never a 403.
    const stranger = await call(as(s, '2'), 'POST', `${STUDENT}/attendance-confirmation`, {
      allocationId: alloc.s1,
      confirmed: true,
    });
    expect(stranger.statusCode).toBe(404);
    expect(
      (
        await call(as(s, '1'), 'POST', `${STUDENT}/attendance-confirmation`, {
          allocationId: alloc.s1,
          confirmed: false,
        })
      ).statusCode,
    ).toBe(400);
    const first = data<{ confirmedAt: string }>(
      await call(as(s, '1'), 'POST', `${STUDENT}/attendance-confirmation`, {
        allocationId: alloc.s1,
        confirmed: true,
      }),
    );
    const repeat = data<{ confirmedAt: string }>(
      await call(as(s, '1'), 'POST', `${STUDENT}/attendance-confirmation`, {
        allocationId: alloc.s1,
        confirmed: true,
      }),
    );
    expect(repeat.confirmedAt).toBe(first.confirmedAt);
    expect(
      appAudit.filter((event) => event.action === 'level3.attendance.confirmed'),
    ).not.toHaveLength(0);

    // A closed window refuses the confirmation.
    data(
      await call('portal', 'PUT', `${ADMIN}/shortlist/config`, {
        examId: s.level3,
        level2ExamId: s.level2,
        criteria: { maximumRank: 3 },
        attendanceConfirmation: {
          opensAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          closesAt: new Date(Date.now() - 86_400_000).toISOString(),
        },
      }),
    );
    const closed = await call(as(s, '2'), 'POST', `${STUDENT}/attendance-confirmation`, {
      allocationId: alloc.s2,
      confirmed: true,
    });
    expect(closed.statusCode).toBe(409);
    expect(errorOf(closed).code).toBe('CONFIRMATION_CLOSED');
  });

  it('generates, publishes and serves admit cards under the access rules', async () => {
    const { s, alloc } = await allocated();
    const generated = data<{ generated: number; alreadyExisting: number }>(
      await call('portal', 'POST', `${ADMIN}/admit-cards/generate`, {
        examId: s.level3,
        allocationIds: [],
      }),
    );
    expect(generated).toMatchObject({ generated: 2, alreadyExisting: 0 });
    const repeat = data<{ generated: number; alreadyExisting: number }>(
      await call('portal', 'POST', `${ADMIN}/admit-cards/generate`, {
        examId: s.level3,
        allocationIds: [],
      }),
    );
    expect(repeat).toMatchObject({ generated: 0, alreadyExisting: 2 });

    // Not published yet: the student has nothing to download.
    expect((await call(as(s, '1'), 'GET', `${STUDENT}/admit-card`)).statusCode).toBe(404);
    const published = data<{ published: number }>(
      await call('portal', 'POST', `${ADMIN}/admit-cards/publish`, { examId: s.level3 }),
    );
    expect(published.published).toBe(2);
    expect(
      data<{ published: number }>(
        await call('portal', 'POST', `${ADMIN}/admit-cards/publish`, { examId: s.level3 }),
      ).published,
    ).toBe(0);

    // Published but attendance not confirmed.
    const unconfirmed = await call(as(s, '1'), 'GET', `${STUDENT}/admit-card`);
    expect(unconfirmed.statusCode).toBe(409);
    expect(errorOf(unconfirmed).code).toBe('ATTENDANCE_NOT_CONFIRMED');

    data(
      await call(as(s, '1'), 'POST', `${STUDENT}/attendance-confirmation`, {
        allocationId: alloc.s1,
        confirmed: true,
      }),
    );
    const pdf = await call(as(s, '1'), 'GET', `${STUDENT}/admit-card`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.rawBody.subarray(0, 4).toString()).toBe('%PDF');
    // A student without an allocation or shortlist has nothing, whatever they ask.
    expect((await call(as(s, '5'), 'GET', `${STUDENT}/admit-card`)).statusCode).toBe(404);
    expect((await call(null, 'GET', `${STUDENT}/admit-card`)).statusCode).toBe(401);
    const view = data<{ admitCardStatus: string }>(
      await call(as(s, '1'), 'GET', `${STUDENT}/allocation`),
    );
    expect(view.admitCardStatus).toBe('AVAILABLE');

    // Administrators: list, one card, the other school's administrator, bulk.
    const list = data<{ items: { id: string; allocationId: string; status: string }[] }>(
      await call('portal', 'GET', `${ADMIN}/admit-cards?examId=${s.level3}`),
    );
    expect(list.items).toHaveLength(2);
    const card = list.items.find((item) => item.allocationId === alloc.s1);
    const one = await call('portal', 'GET', `${ADMIN}/admit-cards/${card?.id ?? ''}`);
    expect(one.statusCode).toBe(200);
    expect(one.rawBody.subarray(0, 4).toString()).toBe('%PDF');
    expect(
      (await call('schoolAdminA', 'GET', `${ADMIN}/admit-cards/${card?.id ?? ''}`)).statusCode,
    ).toBe(200);
    expect(
      (await call('schoolAdminB', 'GET', `${ADMIN}/admit-cards/${card?.id ?? ''}`)).statusCode,
    ).toBe(404);
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/admit-cards/${card?.id ?? ''}`)).statusCode,
    ).toBe(404);
    const bulk = await call('portal', 'POST', `${ADMIN}/admit-cards/bulk-download`, {
      examId: s.level3,
      allocationIds: [alloc.s1, alloc.s2],
    });
    expect(bulk.statusCode).toBe(200);
    expect(bulk.headers['content-type']).toContain('application/zip');
    expect(bulk.rawBody.subarray(0, 2).toString()).toBe('PK');
    const tooMany = await call('portal', 'POST', `${ADMIN}/admit-cards/bulk-download`, {
      examId: s.level3,
      allocationIds: Array.from({ length: 201 }, () => randomUUID()),
    });
    expect(tooMany.statusCode).toBe(400);
  });

  it('verifies the QR token publicly and rejects tampered, superseded and cancelled cards', async () => {
    const { s, alloc, venue } = await allocated();
    data(
      await call('portal', 'POST', `${ADMIN}/admit-cards/generate`, {
        examId: s.level3,
        allocationIds: [],
      }),
    );
    data(await call('portal', 'POST', `${ADMIN}/admit-cards/publish`, { examId: s.level3 }));
    const pdf = await call(as(s, '1'), 'GET', `${STUDENT}/admit-card`);
    expect(pdf.statusCode).toBe(409);

    const tokenOf = async (allocationId: string) => {
      const { signAdmitCardToken } = await import('../../src/modules/level3/level3.rules.js');
      const card = await sql<{ id: string; document_version: number }>`
        select id, document_version from level3_admit_cards
        where allocation_id = ${allocationId} and status in ('GENERATED', 'PUBLISHED')`.execute(
        database.db,
      );
      const secret = app.deps.config.admitCards.signingSecret;
      return signAdmitCardToken(secret, {
        admitCardId: card.rows[0]?.id ?? '',
        version: card.rows[0]?.document_version ?? 0,
      });
    };
    const oldToken = await tokenOf(alloc.s1 ?? '');
    const valid = data<{ valid: boolean; status: string; rollNumber?: string; venue?: string }>(
      await call(null, 'GET', `${PUBLIC}/admit-cards/verify/${oldToken}`),
    );
    expect(valid).toMatchObject({ valid: true, status: 'VALID', venue: 'ABC Public School' });
    expect(valid.rollNumber).toMatch(/^L3-/);
    // Only the minimum for the venue staff comes back.
    expect(Object.keys(valid).sort()).toEqual(
      ['examDate', 'rollNumber', 'slot', 'status', 'studentName', 'valid', 'venue'].sort(),
    );

    const tampered = `${oldToken.slice(0, -3)}AAA`;
    expect(
      data<{ valid: boolean; status: string }>(
        await call(null, 'GET', `${PUBLIC}/admit-cards/verify/${tampered}`),
      ),
    ).toEqual({ valid: false, status: 'INVALID' });
    expect(
      data<{ status: string }>(
        await call(null, 'GET', `${PUBLIC}/admit-cards/verify/not-a-token-at-all`),
      ).status,
    ).toBe('INVALID');

    // Moving the student supersedes the published card with a new, published version.
    const slotB = await createSlot(venue, {
      startTime: '12:00',
      endTime: '13:00',
      reportingTime: '11:30',
    });
    data(
      await call('portal', 'PUT', `${ADMIN}/allocations/${alloc.s1}`, {
        venueId: venue,
        slotId: slotB,
        reason: 'Afternoon batch',
      }),
    );
    expect(
      data<{ status: string; valid: boolean }>(
        await call(null, 'GET', `${PUBLIC}/admit-cards/verify/${oldToken}`),
      ),
    ).toMatchObject({ valid: false, status: 'SUPERSEDED' });
    const newToken = await tokenOf(alloc.s1 ?? '');
    expect(newToken).not.toBe(oldToken);
    expect(
      data<{ status: string }>(await call(null, 'GET', `${PUBLIC}/admit-cards/verify/${newToken}`))
        .status,
    ).toBe('VALID');
    const versions = await sql<{ document_version: number; status: string }>`
      select document_version, status from level3_admit_cards where allocation_id = ${alloc.s1 ?? ''}
      order by document_version`.execute(database.db);
    expect(versions.rows).toEqual([
      { document_version: 1, status: 'SUPERSEDED' },
      { document_version: 2, status: 'PUBLISHED' },
    ]);

    // Cancelling the allocation cancels the card.
    data(
      await call('portal', 'DELETE', `${ADMIN}/allocations/${alloc.s1}`, {
        reason: 'Disqualified',
      }),
    );
    expect(
      data<{ status: string; valid: boolean }>(
        await call(null, 'GET', `${PUBLIC}/admit-cards/verify/${newToken}`),
      ),
    ).toMatchObject({ valid: false, status: 'CANCELLED' });
    const logged = await sql<{
      n: string;
    }>`select count(*) as n from level3_admit_card_verifications`.execute(database.db);
    expect(Number(logged.rows[0]?.n)).toBeGreaterThanOrEqual(5);
  });

  it('reissues a published card and notifies when a venue changes after publication', async () => {
    const { s, alloc, venue } = await allocated();
    data(
      await call('portal', 'POST', `${ADMIN}/admit-cards/generate`, {
        examId: s.level3,
        allocationIds: [],
      }),
    );
    data(await call('portal', 'POST', `${ADMIN}/admit-cards/publish`, { examId: s.level3 }));
    data(
      await call(as(s, '1'), 'POST', `${STUDENT}/attendance-confirmation`, {
        allocationId: alloc.s1,
        confirmed: true,
      }),
    );
    data(await call('portal', 'PUT', `${ADMIN}/venues/${venue}`, { address: 'New Road 5' }));
    const versions = await sql<{ document_version: number; status: string }>`
      select document_version, status from level3_admit_cards where allocation_id = ${alloc.s1 ?? ''}
      order by document_version`.execute(database.db);
    expect(versions.rows.map((row) => row.status)).toEqual(['SUPERSEDED', 'PUBLISHED']);
    // The confirmation must be given again for the changed venue.
    const view = data<{ attendanceStatus: string }>(
      await call(as(s, '1'), 'GET', `${STUDENT}/allocation`),
    );
    expect(view.attendanceStatus).toBe('PENDING');
    const notices = await sql<{ n: string }>`
      select count(*) as n from notifications
      where user_id = ${s.ids.s1 ?? ''} and title like 'Your Level 3 exam details changed'`.execute(
      database.db,
    );
    expect(Number(notices.rows[0]?.n)).toBeGreaterThanOrEqual(1);
  });

  it('isolates schools and students in the lists', async () => {
    const { s } = await allocated();
    const mine = data<{ items: { studentId: string }[] }>(
      await call('schoolAdminA', 'GET', `${ADMIN}/allocations?examId=${s.level3}`),
    );
    expect(mine.items.map((item) => item.studentId)).toEqual([s.ids.s1, s.ids.s2]);
    const theirs = data<{ items: unknown[] }>(
      await call('schoolAdminB', 'GET', `${ADMIN}/allocations?examId=${s.level3}`),
    );
    expect(theirs.items).toHaveLength(0);
    // A student cannot use the administrator routes at all.
    expect(
      (await call(as(s, '1'), 'GET', `${ADMIN}/allocations?examId=${s.level3}`)).statusCode,
    ).toBe(403);
    expect(
      (
        await call('schoolAdminA', 'POST', `${ADMIN}/allocations/auto`, {
          examId: s.level3,
          allocationStrategy: 'CAPACITY',
        })
      ).statusCode,
    ).toBe(403);
    // Another organization sees nothing.
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/allocations?examId=${s.level3}`)).statusCode,
    ).toBe(404);
  });
});
