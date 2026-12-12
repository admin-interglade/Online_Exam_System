import { randomUUID } from 'node:crypto';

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
 * Student category management and exam age configuration (R20-R22) against PostgreSQL.
 * Set TEST_DATABASE_URL to enable. Admins are injected with an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const CATEGORIES = '/api/v1/admin/student-categories';
const EXAMS = '/api/v1/admin/exams';

interface Category {
  id: string;
  code: string;
  name: string;
  minAge: number;
  maxAge: number;
  minGrade: number;
  maxGrade: number;
  grades: number[];
  ageCutoffDate: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  availableForNewExams: boolean;
  examCount: number;
  updatedAt: string;
  exams: { id: string; title: string; status: string }[];
}
interface Exam {
  id: string;
  status: string;
  minAge: number | null;
  maxAge: number | null;
  effectiveAgeRange: { minAge: number; maxAge: number };
  category: { id: string; active: boolean };
  updatedAt: string;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('student categories and exam configuration API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string }[];
  const audited = (action: string) => auditEvents.some((event) => event.action === action);
  let sequence = 0;
  let levelId: string;

  async function createUser(role: Role, organizationId: string): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `sc.${run}.${n}@example.com`,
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
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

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
  const category = (overrides: Record<string, unknown> = {}) => ({
    name: `Cat ${run} ${String((sequence += 1))}`,
    minAge: 9,
    maxAge: 12,
    grades: [4, 5, 6],
    ...overrides,
  });
  const create = async (who: string, overrides: Record<string, unknown> = {}) =>
    data<Category>(await call(who, 'POST', CATEGORIES, category(overrides)), 201);
  const exam = (categoryId: string, overrides: Record<string, unknown> = {}) => ({
    code: `EX-${run}-${String((sequence += 1))}`,
    title: 'Maths Olympiad',
    categoryId,
    examLevelId: levelId,
    durationMinutes: 60,
    totalMarks: 100,
    ...overrides,
  });

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    levelId = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: `L-${run}`, name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    principals.set('portalA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('portalB', await createUser(ROLES.PORTAL_ADMIN, orgB));
    principals.set('studentA', await createUser(ROLES.STUDENT, orgA));
    const schoolAdmin = await createUser(ROLES.SCHOOL_ADMIN, orgA);
    principals.set('schoolAdminA', schoolAdmin);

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

  it('needs a session; School Admins may read but not change; students are refused', async () => {
    expect((await call(null, 'GET', CATEGORIES)).statusCode).toBe(401);
    expect((await call('studentA', 'GET', CATEGORIES)).statusCode).toBe(403);
    expect((await call('schoolAdminA', 'GET', CATEGORIES)).statusCode).toBe(200);
    expect((await call('schoolAdminA', 'POST', CATEGORIES, category())).statusCode).toBe(403);
    expect((await call('studentA', 'GET', `${EXAMS}/${randomUUID()}`)).statusCode).toBe(403);
  });

  it('creates a category with grades, cut-off date and status, and lists it with filters', async () => {
    const created = await create('portalA', {
      name: `Junior ${run}`,
      grades: [6, 4, 5],
      ageCutoffDate: '2026-11-01',
    });
    expect(created).toMatchObject({
      minGrade: 4,
      maxGrade: 6,
      grades: [4, 5, 6],
      ageCutoffDate: '2026-11-01',
      status: 'ACTIVE',
      availableForNewExams: true,
      examCount: 0,
    });

    const listed = await call(
      'portalA',
      'GET',
      `${CATEGORIES}?q=junior%20${run}&status=ACTIVE&age=10&grade=5`,
    );
    expect(data<Category[]>(listed).map((item) => item.id)).toEqual([created.id]);
    const none = await call('portalA', 'GET', `${CATEGORIES}?q=junior%20${run}&grade=9`);
    expect(data<Category[]>(none)).toEqual([]);
    expect(audited('student-categories.category.created')).toBe(true);
  });

  it('keeps organizations apart', async () => {
    const created = await create('portalA');
    expect((await call('portalB', 'GET', `${CATEGORIES}/${created.id}`)).statusCode).toBe(404);
    expect(
      (await call('portalB', 'PUT', `${CATEGORIES}/${created.id}`, { maxAge: 13 })).statusCode,
    ).toBe(404);
  });

  it('rejects overlapping active categories and a repeated name, showing why', async () => {
    const base = await create('portalA', {
      name: `Base ${run}`,
      minAge: 20,
      maxAge: 22,
      grades: [11, 12],
    });
    const clash = await call(
      'portalA',
      'POST',
      CATEGORIES,
      category({ minAge: 22, maxAge: 24, grades: [12] }),
    );
    expect(clash.statusCode).toBe(409);
    expect(errorOf(clash).details?.[0]).toMatchObject({ field: 'minAge' });
    expect(errorOf(clash).details?.[0]?.issue).toContain(base.name);

    // Same ages, different grades: no overlap.
    await create('portalA', { minAge: 20, maxAge: 22, grades: [9, 10] });

    const duplicate = await call(
      'portalA',
      'POST',
      CATEGORIES,
      category({ name: base.name.toUpperCase(), minAge: 30, maxAge: 31, grades: [1] }),
    );
    expect(duplicate.statusCode).toBe(409);
    expect(errorOf(duplicate).details?.[0]?.field).toBe('name');
  });

  it('validates ages and grades with field errors', async () => {
    const bad = await call('portalA', 'POST', CATEGORIES, category({ minAge: 13, maxAge: 12 }));
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).details?.map((detail) => detail.field)).toContain('minAge');
    const gap = await call('portalA', 'POST', CATEGORIES, category({ grades: [4, 6] }));
    expect(gap.statusCode).toBe(400);
    expect(errorOf(gap).details?.[0]?.field).toBe('grades');
  });

  it('edits a category, re-checks overlap and refuses a stale update', async () => {
    const first = await create('portalA', { minAge: 40, maxAge: 41, grades: [1] });
    const second = await create('portalA', { minAge: 43, maxAge: 44, grades: [1] });

    const widened = await call('portalA', 'PUT', `${CATEGORIES}/${second.id}`, {
      minAge: 42,
      expectedUpdatedAt: second.updatedAt,
    });
    const updated = data<Category>(widened);
    expect(updated).toMatchObject({ minAge: 42, maxAge: 44 });

    const overlap = await call('portalA', 'PUT', `${CATEGORIES}/${second.id}`, { minAge: 41 });
    expect(overlap.statusCode).toBe(409);
    expect(errorOf(overlap).details?.[0]?.field).toBe('minAge');

    const stale = await call('portalA', 'PUT', `${CATEGORIES}/${second.id}`, {
      maxAge: 45,
      expectedUpdatedAt: second.updatedAt,
    });
    expect(stale.statusCode).toBe(409);
    expect(first.id).not.toBe(second.id);
  });

  it('deactivates instead of deleting, blocks new exams on it, and re-activates with an overlap check', async () => {
    const created = await create('portalA', { minAge: 50, maxAge: 52, grades: [2] });
    const exampleExam = data<Exam>(await call('portalA', 'POST', EXAMS, exam(created.id)), 201);
    expect(exampleExam.status).toBe('DRAFT');

    expect((await call('portalA', 'DELETE', `${CATEGORIES}/${created.id}`)).statusCode).toBe(404);

    const off = data<Category>(
      await call('portalA', 'POST', `${CATEGORIES}/${created.id}/deactivate`, {}),
    );
    expect(off).toMatchObject({ status: 'INACTIVE', availableForNewExams: false, examCount: 1 });
    expect(off.exams.map((item) => item.id)).toEqual([exampleExam.id]);
    // Repeating is harmless, and the exam keeps its category.
    expect(
      data<Category>(await call('portalA', 'POST', `${CATEGORIES}/${created.id}/deactivate`, {}))
        .status,
    ).toBe('INACTIVE');
    expect(
      data<Exam>(await call('portalA', 'GET', `${EXAMS}/${exampleExam.id}`)).category,
    ).toMatchObject({ id: created.id, active: false });

    const blocked = await call('portalA', 'POST', EXAMS, exam(created.id));
    expect(blocked.statusCode).toBe(409);
    expect(errorOf(blocked).details?.[0]?.field).toBe('categoryId');

    // Another active category now takes the same range; re-activating would overlap.
    await create('portalA', { minAge: 50, maxAge: 52, grades: [2] });
    expect(
      (await call('portalA', 'POST', `${CATEGORIES}/${created.id}/activate`, {})).statusCode,
    ).toBe(409);
    expect(audited('student-categories.category.deactivated')).toBe(true);
  });

  it('reads, creates and updates an exam’s ages (R20, R21, R22)', async () => {
    const cat = await create('portalA', { minAge: 60, maxAge: 66, grades: [3] });
    const created = data<Exam>(await call('portalA', 'POST', EXAMS, exam(cat.id)), 201);
    expect(created).toMatchObject({
      minAge: null,
      maxAge: null,
      effectiveAgeRange: { minAge: 60, maxAge: 66 },
    });

    const withAges = data<Exam>(
      await call('portalA', 'PUT', `${EXAMS}/${created.id}`, { minAge: 61, maxAge: 64 }),
    );
    expect(withAges).toMatchObject({
      minAge: 61,
      maxAge: 64,
      effectiveAgeRange: { minAge: 61, maxAge: 64 },
    });
    expect(data<Exam>(await call('portalA', 'GET', `${EXAMS}/${created.id}`))).toMatchObject({
      minAge: 61,
      maxAge: 64,
    });

    const outside = await call('portalA', 'PUT', `${EXAMS}/${created.id}`, {
      minAge: 55,
      maxAge: 70,
    });
    expect(outside.statusCode).toBe(400);
    expect(
      errorOf(outside)
        .details?.map((detail) => detail.field)
        .sort(),
    ).toEqual(['maxAge', 'minAge']);

    const stale = await call('portalA', 'PUT', `${EXAMS}/${created.id}`, {
      title: 'New',
      expectedUpdatedAt: created.updatedAt,
    });
    expect(stale.statusCode).toBe(409);

    const cleared = data<Exam>(
      await call('portalA', 'PUT', `${EXAMS}/${created.id}`, { minAge: null, maxAge: null }),
    );
    expect(cleared.minAge).toBeNull();

    expect((await call('portalA', 'PUT', `${EXAMS}/${created.id}`, { minAge: 9 })).statusCode).toBe(
      400,
    );
    expect((await call('portalA', 'GET', `${EXAMS}/${randomUUID()}`)).statusCode).toBe(404);
    expect((await call('portalB', 'GET', `${EXAMS}/${created.id}`)).statusCode).toBe(404);
  });

  it('applies an exam’s own ages in the public eligibility check', async () => {
    // Covered by the public-site suite's exam fixtures; here the stored limits are asserted.
    const cat = await create('portalA', { minAge: 70, maxAge: 74, grades: [8] });
    const created = data<Exam>(
      await call('portalA', 'POST', EXAMS, exam(cat.id, { minAge: 71, maxAge: 73 })),
      201,
    );
    const row = await database.db
      .selectFrom('exams')
      .select(['age_min', 'age_max'])
      .where('id', '=', created.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ age_min: 71, age_max: 73 });
  });
});
