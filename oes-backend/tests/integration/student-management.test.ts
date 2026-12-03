import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import { ScryptPasswordHasher } from '../../src/common/security/password.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { DbSessionResolver, permissionsForRole } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Central student management (ADR 0010) against a real PostgreSQL database. Set
 * TEST_DATABASE_URL to enable. Admins are injected; students sign in for real where it matters.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin/students';
const PASSWORD = 'Granite-Orchard-Kite-58';

interface Envelope<T> {
  data: T;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}
interface Summary {
  id: string;
  name: string;
  status: string;
  category: { id: string; name: string } | null;
  categoryStatus: string;
  grade: number;
}
interface Detail extends Summary {
  dateOfBirth: string;
  allowedActions: string[];
  mergedInto: { id: string } | null;
  pendingChangeRequestId: string | null;
}
interface Page<T> {
  items: T[];
  page: { totalItems: number };
}

describe.skipIf(!url)('Student management API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let passwordHash = '';

  async function createAdmin(role: Role, organizationId: string, schoolId: string | null = null) {
    sequence += 1;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `stm.admin.${run}.${String(sequence)}@example.com`,
        mobile: `+915${run}${String(sequence).padStart(4, '0')}`,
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
      tenant: { organizationId, schoolId },
      expiresAt: new Date(Date.now() + 3_600_000),
    } satisfies Principal;
  }

  async function createStudent(
    organizationId: string,
    name: string,
    options: {
      schoolId?: string | null;
      grade?: number;
      dob?: string;
      categoryId?: string | null;
      status?: 'ACTIVE' | 'PENDING_PAYMENT';
    } = {},
  ) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: options.schoolId ?? null,
        email: `stu.${run}.${n}@example.com`,
        mobile: `+918${run}${n}`,
        password_hash: passwordHash,
        status: options.status ?? 'ACTIVE',
        email_verified: true,
        mobile_verified: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: 'STUDENT' })
      .execute();
    const categoryId =
      options.categoryId === undefined ? (ids.catJunior ?? null) : options.categoryId;
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: user.id,
        organization_id: organizationId,
        school_id: options.schoolId ?? null,
        school_name_other: options.schoolId ? null : 'Some Other School',
        full_name: `${name} ${run}`,
        date_of_birth: options.dob ?? '2016-04-10',
        age_at_registration: 10,
        grade: options.grade ?? 5,
        gender: 'PREFER_NOT_TO_SAY',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        category_id: categoryId,
        category_status: categoryId ? 'ASSIGNED' : 'PENDING_REVIEW',
        category_review_reason: categoryId ? null : 'NO_MATCHING_CATEGORY',
      })
      .execute();
    return { id: user.id, email: `stu.${run}.${n}@example.com` };
  }

  async function createExam(organizationId: string, code: string) {
    const level = await database.db
      .insertInto('exam_levels')
      .values({
        organization_id: organizationId,
        code: `LV-${code}-${run}`,
        name: 'Level',
        sequence: (sequence += 1),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: organizationId,
        category_id: ids.catJunior ?? '',
        exam_level_id: level.id,
        code: `${code}-${run}`,
        title: `Exam ${code}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 86_400_000),
        ends_at: new Date(Date.now() + 86_400_000),
        duration_minutes: 60,
        total_marks: 100,
        published_at: new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return exam.id;
  }

  async function activity(organizationId: string, studentId: string, examId: string) {
    const { rows: reg } = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${organizationId}, ${examId}, ${studentId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const { rows: attempt } = await sql<{ id: string }>`
      insert into exam_attempts (organization_id, exam_id, student_id, registration_id, attempt_number, status, expires_at, submitted_at)
      values (${organizationId}, ${examId}, ${studentId}, ${reg[0]?.id}, 1, 'SUBMITTED', now() + interval '1 hour', now()) returning id
    `.execute(database.db);
    const attemptId = attempt[0]?.id ?? '';
    await sql`
      insert into results (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage, correct_count, incorrect_count, unanswered_count, outcome, status, computed_at, published_at)
      values (${organizationId}, ${examId}, ${studentId}, ${attemptId}, 100, 72, 72, 18, 5, 2, 'PASS', 'PUBLISHED', now(), now())
    `.execute(database.db);
    await sql`
      insert into payments (organization_id, student_id, purpose, amount, status, provider, idempotency_key, paid_at)
      values (${organizationId}, ${studentId}, 'REGISTRATION_FEE', '500.00', 'SUCCEEDED', 'mock', ${randomUUID()}, now())
    `.execute(database.db);
    await sql`
      insert into proctoring_snapshots (organization_id, attempt_id, captured_at, storage_key, content_type, size_bytes, sha256, flags, review_status, retention_until)
      values (${organizationId}, ${attemptId}, now(), ${`snap/${randomUUID()}.jpg`}, 'image/jpeg', 100, ${'b'.repeat(64)}, array['NO_FACE']::text[], 'PENDING', now() + interval '30 days')
    `.execute(database.db);
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path.startsWith('/api') ? path : `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const login = (identifier: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ALLOWED_ORIGIN },
      payload: { identifier, password: PASSWORD },
    });
  const q = (value: string) => encodeURIComponent(value);

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0', AUDIT_SINK: 'database' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    passwordHash = await new ScryptPasswordHasher({ logN: 10 }).hash(PASSWORD);
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);

    for (const [key, org, active] of [
      ['schoolA1', orgA, true],
      ['schoolA2', orgA, true],
      ['schoolClosed', orgA, false],
      ['schoolB1', orgB, true],
    ] as const) {
      const row = await database.db
        .insertInto('schools')
        .values({ organization_id: org, name: `${key} ${run}`, is_active: active })
        .returning('id')
        .executeTakeFirstOrThrow();
      ids[key] = row.id;
    }
    for (const [key, code, minGrade, maxGrade] of [
      ['catJunior', 'JR', 1, 6],
      ['catSenior', 'SR', 7, 12],
    ] as const) {
      const row = await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `${code}-${run}`,
          name: `${code === 'JR' ? 'Junior' : 'Senior'} ${run}`,
          min_age: 4,
          max_age: 25,
          min_grade: minGrade,
          max_grade: maxGrade,
          priority: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      ids[key] = row.id;
    }

    principals.set('portal', await createAdmin(ROLES.PORTAL_ADMIN, orgA));
    principals.set('portalB', await createAdmin(ROLES.PORTAL_ADMIN, orgB));
    principals.set(
      'schoolAdmin',
      await createAdmin(ROLES.SCHOOL_ADMIN, orgA, ids.schoolA1 ?? null),
    );

    const config = testConfig(env);
    const real = new DbSessionResolver({ db: database.db, config });
    const built = await buildTestApp({
      env,
      databaseAudit: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          if (typeof who === 'string') return Promise.resolve(principals.get(who) ?? null);
          return real.resolve(request);
        },
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('is for organization-level admins only', async () => {
    expect((await call(null, 'GET', '/')).statusCode).toBe(401);
    expect((await call('schoolAdmin', 'GET', '/')).statusCode).toBe(403);
  });

  it('lists the categories of the organization for the filters', async () => {
    const options = data<{ categories: { id: string }[]; grades: number[] }>(
      await call('portal', 'GET', '/options'),
    );
    expect(options.categories.map((category) => category.id)).toEqual([
      ids.catJunior,
      ids.catSenior,
    ]);
    expect(options.grades).toHaveLength(12);
  });

  it('searches across schools with combined filters, and never shows another organization', async () => {
    const asha = await createStudent(orgA, 'Asha Search', {
      schoolId: ids.schoolA1 ?? null,
      grade: 4,
    });
    await createStudent(orgA, 'Asha Other', { schoolId: ids.schoolA2 ?? null, grade: 4 });
    await createStudent(orgA, 'Pending Review', { categoryId: null, grade: 9 });
    await createStudent(orgB, 'Asha Foreign', {});

    const byName = data<Page<Summary>>(
      await call('portal', 'GET', `/?name=${q(`asha`)}&pageSize=100`),
    );
    expect(byName.items.every((item) => item.name.startsWith('Asha'))).toBe(true);
    expect(byName.items.some((item) => item.name.includes('Foreign'))).toBe(false);

    const combined = data<Page<Summary>>(
      await call(
        'portal',
        'GET',
        `/?name=asha&schoolId=${ids.schoolA1 ?? ''}&grade=4&status=ACTIVE`,
      ),
    );
    expect(combined.items.map((item) => item.id)).toEqual([asha.id]);
    expect(
      data<Page<Summary>>(await call('portal', 'GET', `/?email=${q(asha.email)}`)).page.totalItems,
    ).toBe(1);
    const review = data<Page<Summary>>(
      await call('portal', 'GET', `/?category=PENDING_REVIEW&grade=9`),
    );
    expect(review.items.every((item) => item.categoryStatus === 'PENDING_REVIEW')).toBe(true);
    expect((await call('portal', 'GET', '/?status=SOMETHING')).statusCode).toBe(400);
    expect((await call('portalB', 'GET', `/${asha.id}`)).statusCode).toBe(404);
  });

  it('shows details with payments, attempts, results and proctoring flags', async () => {
    const student = await createStudent(orgA, 'Detail Kid', { schoolId: ids.schoolA1 ?? null });
    await activity(orgA, student.id, await createExam(orgA, 'DET'));
    const detail = data<Detail>(await call('portal', 'GET', `/${student.id}`));
    expect(detail).toMatchObject({
      status: 'ACTIVE',
      allowedActions: ['EDIT', 'DEACTIVATE', 'MERGE'],
    });
    expect(
      data<{ items: unknown[] }>(await call('portal', 'GET', `/${student.id}/payments`)).items,
    ).toHaveLength(1);
    expect(
      data<{ items: unknown[] }>(await call('portal', 'GET', `/${student.id}/attempts`)).items,
    ).toHaveLength(1);
    const results = data<{ items: { percentage: string; outcome: string }[] }>(
      await call('portal', 'GET', `/${student.id}/results`),
    );
    expect(results.items[0]).toMatchObject({ outcome: 'PASS' });
    const proctoring = data<{ flaggedSnapshots: { flags: string[] }[] }>(
      await call('portal', 'GET', `/${student.id}/proctoring`),
    );
    expect(proctoring.flaggedSnapshots[0]?.flags).toEqual(['NO_FACE']);
  });

  it('corrects DOB, grade and school with a reason, recalculates the category, and records old and new values', async () => {
    const student = await createStudent(orgA, 'Edit Kid', {
      schoolId: ids.schoolA1 ?? null,
      grade: 5,
    });
    expect((await call('portal', 'PATCH', `/${student.id}`, { grade: 8 })).statusCode).toBe(400);
    expect(
      (
        await call('portal', 'PATCH', `/${student.id}`, {
          schoolId: ids.schoolB1,
          reason: 'Moved schools',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      errorOf(
        await call('portal', 'PATCH', `/${student.id}`, {
          schoolId: ids.schoolClosed,
          reason: 'Moved schools',
        }),
      ).code,
    ).toBe('SCHOOL_INACTIVE');
    const tooYoung = await call('portal', 'PATCH', `/${student.id}`, {
      dateOfBirth: '2025-01-01',
      reason: 'Typo in the year',
    });
    expect(errorOf(tooYoung).details?.[0]?.field).toBe('body.dateOfBirth');

    const updated = data<{
      student: Detail;
      updatedFields: string[];
      categoryRecalculated: boolean;
      categoryBefore: { id: string | null };
      categoryAfter: { id: string | null };
    }>(
      await call('portal', 'PATCH', `/${student.id}`, {
        grade: 8,
        dateOfBirth: '2013-02-01',
        schoolId: ids.schoolA2,
        reason: 'Correction requested by parent',
      }),
    );
    expect(updated).toMatchObject({
      updatedFields: ['dateOfBirth', 'grade', 'schoolId'],
      categoryRecalculated: true,
      categoryBefore: { id: ids.catJunior },
      categoryAfter: { id: ids.catSenior },
      student: { grade: 8, dateOfBirth: '2013-02-01', category: { id: ids.catSenior } },
    });

    const history = data<{
      profileChanges: {
        changes: { field: string; from: unknown; to: unknown }[];
        reason: string;
      }[];
      audit: { available: boolean; entries: { action: string }[] };
    }>(await call('portal', 'GET', `/${student.id}/history`));
    expect(history.profileChanges[0]).toMatchObject({
      reason: 'Correction requested by parent',
      changes: [
        { field: 'dateOfBirth', from: '2016-04-10', to: '2013-02-01' },
        { field: 'grade', from: 5, to: 8 },
        { field: 'schoolId', from: ids.schoolA1, to: ids.schoolA2 },
      ],
    });
    expect(history.audit.entries.map((entry) => entry.action)).toContain(
      'students.profile.updated',
    );
  });

  it('deactivates with a reason (sign-in refused) and reactivates to the previous status', async () => {
    const student = await createStudent(orgA, 'Status Kid', { status: 'PENDING_PAYMENT' });
    expect((await login(student.email)).statusCode).toBe(200);
    expect((await call('portal', 'POST', `/${student.id}/deactivate`, {})).statusCode).toBe(400);
    const off = data<{ student: Detail; changed: boolean }>(
      await call('portal', 'POST', `/${student.id}/deactivate`, { reason: 'Suspected fraud' }),
    );
    expect(off).toMatchObject({ changed: true, student: { status: 'DEACTIVATED' } });
    expect((await login(student.email)).statusCode).toBe(403);
    const again = data<{ changed: boolean }>(
      await call('portal', 'POST', `/${student.id}/deactivate`, { reason: 'Suspected fraud' }),
    );
    expect(again.changed).toBe(false);
    const on = data<{ student: Detail }>(
      await call('portal', 'POST', `/${student.id}/reactivate`, { reason: 'Cleared after review' }),
    );
    expect(on.student.status).toBe('PENDING_PAYMENT');
  });

  it('refuses a conflicting merge, then merges in one transaction and keeps every record', async () => {
    const examId = await createExam(orgA, 'MRG');
    const source = await createStudent(orgA, 'Dup Source', { schoolId: ids.schoolA1 ?? null });
    const target = await createStudent(orgA, 'Dup Target', {
      schoolId: ids.schoolA1 ?? null,
      status: 'PENDING_PAYMENT',
    });
    await activity(orgA, source.id, examId);
    await sql`
      insert into exam_registrations (organization_id, exam_id, student_id, status)
      values (${orgA}, ${examId}, ${target.id}, 'PENDING_PAYMENT')
    `.execute(database.db);

    const preview = data<{
      canMerge: boolean;
      conflicts: { code: string }[];
      toMove: Record<string, number>;
    }>(await call('portal', 'GET', `/merge-preview?sourceId=${source.id}&targetId=${target.id}`));
    expect(preview).toMatchObject({
      canMerge: false,
      conflicts: [{ code: 'SAME_EXAM_REGISTRATION' }],
    });
    const body = {
      sourceStudentId: source.id,
      targetStudentId: target.id,
      reason: 'Same student registered twice',
      identityVerification: 'Checked birth certificate and both email inboxes',
      confirm: true,
    };
    const blocked = await call('portal', 'POST', '/merge', body);
    expect(errorOf(blocked).code).toBe('STUDENT_MERGE_CONFLICT');
    expect(
      data<{ items: unknown[] }>(await call('portal', 'GET', `/${source.id}/payments`)).items,
    ).toHaveLength(1);

    await sql`delete from exam_registrations where student_id = ${target.id}`.execute(database.db);
    expect((await call('portal', 'POST', '/merge', { ...body, confirm: false })).statusCode).toBe(
      400,
    );
    const merged = data<{ moved: Record<string, number>; source: Detail; target: Detail }>(
      await call('portal', 'POST', '/merge', body),
    );
    expect(merged.moved).toMatchObject({
      payments: 1,
      exam_registrations: 1,
      exam_attempts: 1,
      results: 1,
      targetActivated: 1,
    });
    expect(merged.source).toMatchObject({
      status: 'MERGED',
      mergedInto: { id: target.id },
      allowedActions: [],
    });
    expect(merged.target.status).toBe('ACTIVE');
    expect(
      data<{ items: unknown[] }>(await call('portal', 'GET', `/${target.id}/results`)).items,
    ).toHaveLength(1);
    expect(
      data<{ flaggedSnapshots: unknown[] }>(await call('portal', 'GET', `/${target.id}/proctoring`))
        .flaggedSnapshots,
    ).toHaveLength(1);

    expect(errorOf(await call('portal', 'POST', '/merge', body)).code).toBe('STUDENT_MERGED');
    expect(
      errorOf(
        await call('portal', 'PATCH', `/${source.id}`, { grade: 6, reason: 'Late correction' }),
      ).code,
    ).toBe('STUDENT_MERGED');
    expect((await login(source.email)).statusCode).toBe(403);
  });

  it('lets a student request a correction and an admin approve or reject it once', async () => {
    const student = await createStudent(orgA, 'Request Kid', {
      schoolId: ids.schoolA1 ?? null,
      grade: 5,
    });
    principals.set('student', {
      userId: student.id,
      sessionId: randomUUID(),
      roles: [ROLES.STUDENT],
      permissions: permissionsForRole(ROLES.STUDENT),
      tenant: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const own = '/api/v1/student/profile-change-requests';
    expect((await call('portal', 'POST', own, { grade: 7 })).statusCode).toBe(403);
    const submitted = data<{ id: string; status: string }>(
      await call('student', 'POST', own, { grade: 7, note: 'I was promoted' }),
      201,
    );
    expect(errorOf(await call('student', 'POST', own, { grade: 8 })).code).toBe(
      'CHANGE_REQUEST_PENDING',
    );

    const queue = data<
      Page<{ id: string; changes: { field: string; current: unknown; requested: unknown }[] }>
    >(await call('portal', 'GET', '/change-requests'));
    const item = queue.items.find((entry) => entry.id === submitted.id);
    expect(item?.changes).toEqual([
      { field: 'grade', current: 5, requested: 7, currentLabel: null, requestedLabel: null },
    ]);
    expect((await call('portalB', 'GET', `/change-requests/${submitted.id}`)).statusCode).toBe(404);

    const approved = data<{
      request: { status: string };
      update: { categoryAfter: { id: string } };
    }>(
      await call('portal', 'POST', `/change-requests/${submitted.id}/decision`, {
        decision: 'APPROVED',
        reason: 'Verified with the school',
      }),
    );
    expect(approved).toMatchObject({
      request: { status: 'APPROVED' },
      update: { categoryAfter: { id: ids.catSenior } },
    });
    expect(data<Detail>(await call('portal', 'GET', `/${student.id}`)).grade).toBe(7);
    expect(
      errorOf(
        await call('portal', 'POST', `/change-requests/${submitted.id}/decision`, {
          decision: 'REJECTED',
          reason: 'Changed my mind',
        }),
      ).code,
    ).toBe('CHANGE_REQUEST_DECIDED');

    const second = data<{ id: string }>(
      await call('student', 'POST', own, { schoolId: ids.schoolA2 }),
      201,
    );
    const rejected = data<{ request: { status: string; decisionReason: string }; update: null }>(
      await call('portal', 'POST', `/change-requests/${second.id}/decision`, {
        decision: 'REJECTED',
        reason: 'No proof of transfer',
      }),
    );
    expect(rejected).toMatchObject({
      request: { status: 'REJECTED', decisionReason: 'No proof of transfer' },
      update: null,
    });
    const mine = data<{ status: string }[]>(await call('student', 'GET', own));
    expect(mine.map((entry) => entry.status)).toEqual(['REJECTED', 'APPROVED']);
  });
});
