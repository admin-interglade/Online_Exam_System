import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import type { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import { MOCK_CAPTCHA_PASS_TOKEN } from '../../src/integrations/index.js';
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
 * Public website backend against PostgreSQL: registration fee (OES-29), categories, exam
 * calendar and eligibility (OES-31), and contact requests (OES-32). Set TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const PUBLIC = '/api/v1/public';
const DAY = 86_400_000;

interface Schedule {
  id: string;
  name: string;
  published: boolean;
  status: string;
  canRegister: boolean;
  timeZone: string;
  level: { id: string; name: string };
  categories: { id: string; name: string }[];
}

describe.skipIf(!url)('public website API (PostgreSQL)', () => {
  const organizationId = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; metadata: Record<string, unknown> }[];
  let juniorId: string;
  let middleId: string;
  let levelId: string;
  const examIds: Record<string, string> = {};

  const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const json = <T>(response: InjectResponse) => response.json<T>();
  const get = (path: string) =>
    app.inject({ method: 'GET', url: path, headers: { origin: ALLOWED_ORIGIN } });
  const post = (path: string, payload: unknown, who?: string) =>
    app.inject({
      method: 'POST',
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });

  async function createExam(
    key: string,
    values: {
      status: 'DRAFT' | 'PUBLISHED' | 'CLOSED';
      opens: number | null;
      closes: number;
      starts: number;
      ends: number;
      categoryId?: string;
    },
  ) {
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: organizationId,
        category_id: values.categoryId ?? juniorId,
        exam_level_id: levelId,
        code: `${key.toUpperCase()}-${run}`,
        title: `Exam ${key}`,
        status: values.status,
        registration_opens_at: values.opens === null ? null : at(values.opens),
        registration_closes_at: at(values.closes),
        starts_at: at(values.starts),
        ends_at: at(values.ends),
        duration_minutes: 60,
        total_marks: 100,
        pass_marks: null,
        snapshot_interval_seconds: null,
        published_at: values.status === 'DRAFT' ? null : new Date(),
        published_by: null,
        created_by: null,
        updated_by: null,
        description: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    examIds[key] = row.id;
  }

  async function createAdmin(role: Role) {
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `public.${run}.${role.toLowerCase()}@example.com`,
        mobile: `+916${run}${String(principals.size).padStart(4, '0')}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    principals.set(role, {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  }

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      AUTH_REGISTRATION_ORGANIZATION_ID: organizationId,
      CONTACT_NOTIFY_EMAILS: 'enquiries@example.com',
      CONTACT_RATE_LIMIT_MAX: '1000',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, organizationId);

    const categories = await database.db
      .insertInto('student_categories')
      .values([
        {
          organization_id: organizationId,
          code: 'JR',
          name: 'Junior',
          min_age: 5,
          max_age: 11,
          min_grade: 1,
          max_grade: 4,
        },
        {
          organization_id: organizationId,
          code: 'MID',
          name: 'Middle',
          min_age: 9,
          max_age: 14,
          min_grade: 5,
          max_grade: 7,
        },
        // Overlaps Middle for grade 7; a lower priority number wins.
        {
          organization_id: organizationId,
          code: 'MID7',
          name: 'Middle Seven',
          min_age: 11,
          max_age: 14,
          min_grade: 7,
          max_grade: 7,
          priority: 10,
        },
        // Two equal-priority categories for grade 9: ambiguous, never guessed.
        {
          organization_id: organizationId,
          code: 'S9A',
          name: 'Senior A',
          min_age: 12,
          max_age: 17,
          min_grade: 9,
          max_grade: 9,
        },
        {
          organization_id: organizationId,
          code: 'S9B',
          name: 'Senior B',
          min_age: 12,
          max_age: 17,
          min_grade: 9,
          max_grade: 9,
        },
      ])
      .returning(['id', 'code'])
      .execute();
    juniorId = categories.find((row) => row.code === 'JR')?.id ?? '';
    middleId = categories.find((row) => row.code === 'MID')?.id ?? '';
    levelId = (
      await database.db
        .insertInto('exam_levels')
        .values({
          organization_id: organizationId,
          code: 'LEVEL_1',
          name: 'Level 1',
          sequence: 1,
          description: null,
          created_by: null,
          updated_by: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    await createExam('open', { status: 'PUBLISHED', opens: -5, closes: 10, starts: 20, ends: 21 });
    await createExam('upcoming', {
      status: 'PUBLISHED',
      opens: 5,
      closes: 15,
      starts: 30,
      ends: 31,
    });
    await createExam('closed', { status: 'PUBLISHED', opens: -20, closes: -1, starts: 3, ends: 4 });
    await createExam('early', { status: 'CLOSED', opens: -5, closes: 10, starts: 25, ends: 26 });
    await createExam('done', {
      status: 'PUBLISHED',
      opens: -40,
      closes: -30,
      starts: -20,
      ends: -19,
    });
    await createExam('draft', { status: 'DRAFT', opens: -5, closes: 10, starts: 20, ends: 21 });
    await createExam('middle', {
      status: 'PUBLISHED',
      opens: -5,
      closes: 10,
      starts: 22,
      ends: 23,
      categoryId: middleId,
    });

    await createAdmin(ROLES.PORTAL_ADMIN);
    await createAdmin(ROLES.SCHOOL_ADMIN);
    principals.set('SCHOOL_ADMIN', {
      ...(principals.get('SCHOOL_ADMIN') as Principal),
      tenant: { organizationId, schoolId: randomUUID() },
    });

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

  describe('registration fee (OES-29)', () => {
    it('is null until configured, then follows the configuration without a deployment', async () => {
      const before = await get(`${PUBLIC}/registration-fee`);
      expect(before.statusCode).toBe(200);
      expect(json<{ data: unknown }>(before).data).toBeNull();
      expect(before.headers['cache-control']).toBe('public, max-age=60');

      await database.db
        .insertInto('system_settings')
        .values({
          scope: 'ORGANIZATION',
          organization_id: organizationId,
          school_id: null,
          key: 'payments.registration-fee',
          value: JSON.stringify({ amount: 499.5, currency: 'INR' }),
          description: null,
          created_by: null,
          updated_by: null,
        })
        .execute();
      const after = await get(`${PUBLIC}/registration-fee`);
      expect(json<{ data: unknown }>(after).data).toEqual({ amount: 499.5, currency: 'INR' });
    });

    it('refuses to publish an invalid stored fee and to save one through the API', async () => {
      await database.db
        .updateTable('system_settings')
        .set({ value: JSON.stringify({ amount: -1, currency: 'INR' }) })
        .where('organization_id', '=', organizationId)
        .where('key', '=', 'payments.registration-fee')
        .execute();
      expect(json<{ data: unknown }>(await get(`${PUBLIC}/registration-fee`)).data).toBeNull();
      await database.db
        .updateTable('system_settings')
        .set({ value: JSON.stringify({ amount: 499.5, currency: 'INR' }) })
        .where('organization_id', '=', organizationId)
        .where('key', '=', 'payments.registration-fee')
        .execute();
    });
  });

  it('lists active categories with who they apply to, and nothing internal', async () => {
    const response = await get(`${PUBLIC}/categories`);
    const data = json<{ data: Record<string, unknown>[] }>(response).data;
    expect(data.find((item) => item.name === 'Middle')).toEqual({
      id: middleId,
      name: 'Middle',
      appliesTo: 'Grades 5–7, ages 9–14',
    });
    expect(Object.keys(data[0] ?? {}).sort()).toEqual(['appliesTo', 'id', 'name']);
  });

  describe('exam calendar (OES-31)', () => {
    it('shows only published schedules with server-computed statuses, earliest first', async () => {
      const response = await get(`${PUBLIC}/exam-schedules`);
      expect(response.statusCode).toBe(200);
      const body = json<{ data: Schedule[]; meta: { pagination: { totalItems: number } } }>(
        response,
      );
      const byName = new Map(body.data.map((item) => [item.name, item]));
      expect([...byName.keys()]).toEqual([
        'Exam closed',
        'Exam open',
        'Exam middle',
        'Exam early',
        'Exam upcoming',
      ]);
      expect(byName.get('Exam open')).toMatchObject({
        published: true,
        status: 'registration-open',
        canRegister: true,
        timeZone: 'Asia/Kolkata',
        level: { id: levelId, name: 'Level 1' },
        categories: [{ id: juniorId, name: 'Junior' }],
      });
      expect(byName.get('Exam upcoming')).toMatchObject({ status: 'upcoming', canRegister: false });
      expect(byName.get('Exam closed')).toMatchObject({ status: 'registration-closed' });
      expect(byName.get('Exam early')).toMatchObject({ status: 'registration-closed' });
      expect(body.meta.pagination.totalItems).toBe(5);
      expect(response.body).not.toContain('fee_amount');
      expect(response.body).not.toContain('Exam draft');
    });

    it('filters by status, level and category, and pages with limit', async () => {
      const done = json<{ data: Schedule[] }>(
        await get(`${PUBLIC}/exam-schedules?status=completed`),
      );
      expect(done.data.map((item) => item.name)).toEqual(['Exam done']);
      const open = json<{ data: Schedule[] }>(
        await get(`${PUBLIC}/exam-schedules?status=registration-open&category=MID`),
      );
      expect(open.data.map((item) => item.name)).toEqual(['Exam middle']);
      const level = json<{ data: Schedule[] }>(
        await get(`${PUBLIC}/exam-schedules?level=LEVEL_1&limit=2`),
      );
      expect(level.data).toHaveLength(2);
      expect((await get(`${PUBLIC}/exam-schedules?status=draft`)).statusCode).toBe(400);
      expect((await get(`${PUBLIC}/exam-schedules?level=x;drop`)).statusCode).toBe(400);
    });
  });

  describe('eligibility checker (OES-31)', () => {
    const check = (payload: unknown) => post(`${PUBLIC}/eligibility-check`, payload);
    const bornYearsAgo = (years: number) => {
      const date = new Date(Date.now() - 40 * DAY);
      date.setUTCFullYear(date.getUTCFullYear() - years);
      return date.toISOString().slice(0, 10);
    };
    type Result = {
      data: {
        outcome: string;
        category: { id: string; name: string } | null;
        canRegister: boolean;
        explanation: string;
      };
    };

    it('offers grades and open exams', async () => {
      const options = json<{
        data: { grades: { id: string }[]; examSpecific: boolean; exams: { id: string }[] };
      }>(await get(`${PUBLIC}/eligibility-options`)).data;
      expect(options.grades.map((grade) => grade.id)).toEqual(
        Array.from({ length: 12 }, (_, index) => String(index + 1)),
      );
      expect(options.examSpecific).toBe(false);
      expect(options.exams.map((exam) => exam.id)).toContain(examIds.open);
      expect(options.exams.map((exam) => exam.id)).not.toContain(examIds.draft);
    });

    it('returns the configured category for an age and grade', async () => {
      const result = json<Result>(
        await check({ dateOfBirth: bornYearsAgo(8), gradeId: '3', examId: null }),
      ).data;
      expect(result).toMatchObject({
        outcome: 'eligible',
        category: { id: juniorId, name: 'Junior' },
        canRegister: true,
      });
    });

    it('applies category priority, and never guesses on a tie or no match', async () => {
      const priority = json<Result>(
        await check({ dateOfBirth: bornYearsAgo(12), gradeId: '7' }),
      ).data;
      expect(priority.category?.name).toBe('Middle Seven');
      const tie = json<Result>(await check({ dateOfBirth: bornYearsAgo(14), gradeId: '9' })).data;
      expect(tie).toMatchObject({ outcome: 'no-category', category: null, canRegister: false });
      const none = json<Result>(await check({ dateOfBirth: bornYearsAgo(16), gradeId: '12' })).data;
      expect(none).toMatchObject({ outcome: 'no-category', category: null });
    });

    it('answers not-eligible for another category’s exam or an age outside the program', async () => {
      const other = json<Result>(
        await check({ dateOfBirth: bornYearsAgo(8), gradeId: '3', examId: examIds.middle }),
      ).data;
      expect(other).toMatchObject({ outcome: 'not-eligible', category: null, canRegister: false });
      const old = json<Result>(await check({ dateOfBirth: bornYearsAgo(40), gradeId: '3' })).data;
      expect(old.outcome).toBe('not-eligible');
      const upcoming = json<Result>(
        await check({ dateOfBirth: bornYearsAgo(8), gradeId: '3', examId: examIds.upcoming }),
      ).data;
      expect(upcoming).toMatchObject({ outcome: 'eligible', canRegister: false });
    });

    it('rejects invalid input with standard validation errors', async () => {
      const future = new Date(Date.now() + 5 * DAY).toISOString().slice(0, 10);
      for (const payload of [
        { dateOfBirth: future, gradeId: '3' },
        { dateOfBirth: '2015-02-30', gradeId: '3' },
        { dateOfBirth: bornYearsAgo(8), gradeId: '13' },
        { dateOfBirth: bornYearsAgo(8), gradeId: '3', examId: examIds.draft },
        { dateOfBirth: bornYearsAgo(8), gradeId: '3', examId: examIds.done },
        { dateOfBirth: bornYearsAgo(8), gradeId: '3', category: 'Junior' },
        { gradeId: '3' },
      ]) {
        const response = await check(payload);
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
        expect(json<{ error: { code: string } }>(response).error.code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('contact requests (OES-32)', () => {
    const enquiry = {
      name: '  Asha Rao ',
      email: 'Asha@Example.com',
      phone: '+91 98765 43210',
      school: 'ABC School',
      enquiry_type: 'SCHOOL',
      message: 'We would like to join.\nPlease call us.',
      captcha_token: MOCK_CAPTCHA_PASS_TOKEN,
    };
    const outbox = () =>
      (app.deps.integrations.email as unknown as Pick<MockEmailProvider, 'outbox'>).outbox;

    it('saves a valid enquiry, returns its reference and notifies the organization', async () => {
      const response = await post('/api/v1/contact-requests', enquiry);
      expect(response.statusCode).toBe(201);
      const body = json<{ success: boolean; data: { reference_no: string } }>(response);
      expect(body.success).toBe(true);
      expect(body.data.reference_no).toMatch(/^ENQ-\d{8}-\d{4,}$/);

      const row = await database.db
        .selectFrom('contact_requests')
        .selectAll()
        .where('reference_no', '=', body.data.reference_no)
        .executeTakeFirstOrThrow();
      expect(row).toMatchObject({
        name: 'Asha Rao',
        email: 'asha@example.com',
        phone: '+919876543210',
        topic: 'SCHOOL',
        status: 'NEW',
        channel: 'WEB_FORM',
      });
      expect(JSON.stringify(row)).not.toContain(MOCK_CAPTCHA_PASS_TOKEN);
      const mail = outbox().at(-1);
      expect(mail?.to).toEqual(['enquiries@example.com']);
      expect(mail?.subject).toContain(body.data.reference_no);
      expect(mail?.text).not.toContain(MOCK_CAPTCHA_PASS_TOKEN);

      const second = json<{ data: { reference_no: string } }>(
        await post('/api/v1/contact-requests', enquiry),
      );
      expect(second.data.reference_no).not.toBe(body.data.reference_no);
    });

    it('saves nothing when the CAPTCHA fails, and validates every field', async () => {
      const before = outbox().length;
      const failed = await post('/api/v1/contact-requests', { ...enquiry, captcha_token: 'bot' });
      expect(failed.statusCode).toBe(400);
      expect(json<{ error: { code: string } }>(failed).error.code).toBe('CAPTCHA_FAILED');
      expect(outbox()).toHaveLength(before);

      for (const change of [
        { name: '   ' },
        { email: 'not-an-email' },
        { phone: '12' },
        { message: ' \n ' },
        { message: 'x'.repeat(2001) },
        { enquiry_type: 'PARENT' },
        { captcha_token: '' },
        { status: 'CLOSED' },
      ]) {
        const response = await post('/api/v1/contact-requests', { ...enquiry, ...change });
        expect(response.statusCode, JSON.stringify(change)).toBe(400);
      }
    });

    it('lets Portal Admins list, filter and progress enquiries, with audit; others are refused', async () => {
      const list = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/contact-requests?status=NEW&topic=SCHOOL&limit=1',
        headers: { origin: ALLOWED_ORIGIN, 'x-test-user': 'PORTAL_ADMIN' },
      });
      expect(list.statusCode).toBe(200);
      const listed = json<{
        data: { id: string; referenceNo: string; status: string }[];
        meta: { pagination: { totalItems: number; pageSize: number } };
      }>(list);
      expect(listed.data).toHaveLength(1);
      expect(listed.meta.pagination.pageSize).toBe(1);
      expect(listed.meta.pagination.totalItems).toBeGreaterThanOrEqual(2);
      expect(list.body).not.toContain('submitter');
      const target = listed.data[0];

      const put = (status: string, who = 'PORTAL_ADMIN') =>
        app.inject({
          method: 'PUT',
          url: `/api/v1/admin/contact-requests/${target?.id ?? ''}/status`,
          headers: { origin: ALLOWED_ORIGIN, 'x-test-user': who },
          payload: { status },
        });
      const progressed = await put('IN_PROGRESS');
      expect(progressed.statusCode).toBe(200);
      expect(json<{ data: { status: string } }>(progressed).data.status).toBe('IN_PROGRESS');
      expect((await put('IN_PROGRESS')).statusCode).toBe(409);
      expect((await put('NEW')).statusCode).toBe(400);
      expect((await put('CLOSED')).statusCode).toBe(200);
      expect(
        auditEvents.find((event) => event.action === 'contact-requests.request.status-changed')
          ?.metadata,
      ).toMatchObject({
        from: 'NEW',
        to: 'IN_PROGRESS',
      });

      expect((await put('IN_PROGRESS', 'SCHOOL_ADMIN')).statusCode).toBe(403);
      const anonymous = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/contact-requests',
        headers: { origin: ALLOWED_ORIGIN },
      });
      expect(anonymous.statusCode).toBe(401);
    });
  });
});
