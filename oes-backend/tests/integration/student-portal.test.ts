import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import { ALLOWED_ORIGIN, buildTestApp, type TestApp, testConfig } from '../helpers/test-app.js';

/**
 * Student profile (R8, R9), notification centre and dashboard (R18) against PostgreSQL: data
 * scope between students, idempotent read state, locked fields, photo storage, and the
 * dashboard's payment, practice, exam-window and eligibility rules. Set TEST_DATABASE_URL (a
 * disposable database) to enable. Callers are selected with the `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;

// A 1x1 PNG padded to pass the minimum size; the magic bytes are what the server checks.
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const photoBase64 = Buffer.concat([PNG_HEAD, Buffer.alloc(300, 1)]).toString('base64');

describe.skipIf(!url)('student profile, notifications and dashboard (PostgreSQL)', () => {
  const org = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let schoolId: string;
  let categoryId: string;
  let levelId: string;
  let sequence = 0;

  async function createStudent(status: 'ACTIVE' | 'PENDING_PAYMENT' = 'ACTIVE') {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: schoolId,
        email: `portal.${run}.${n}@example.com`,
        mobile: `+917${run}${n}`,
        password_hash: 'scrypt$unused',
        status,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: ROLES.STUDENT })
      .execute();
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: user.id,
        organization_id: org,
        school_id: schoolId,
        school_name_other: null,
        full_name: `Student ${n}`,
        date_of_birth: '2012-05-01',
        age_at_registration: 14,
        grade: 8,
        gender: 'FEMALE',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        category_id: categoryId,
        category_status: 'ASSIGNED',
        category_review_reason: null,
      })
      .execute();
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [ROLES.STUDENT],
      permissions: permissionsForRole(ROLES.STUDENT),
      tenant: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    } satisfies Principal;
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });

  async function notify(
    userId: string,
    title: string,
    extra: { read?: boolean; category?: string } = {},
  ) {
    await database.db
      .insertInto('notifications')
      .values({
        organization_id: org,
        user_id: userId,
        category: (extra.category ?? 'PAYMENT') as 'PAYMENT',
        title,
        message: `${title} message`,
        link: '/app/student',
      })
      .execute();
    if (extra.read) {
      await sql`update notifications set read_at = now() where user_id = ${userId} and title = ${title}`.execute(
        database.db,
      );
    }
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    schoolId = (
      await database.db
        .insertInto('schools')
        .values({ organization_id: org, name: `Portal school ${run}` })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    categoryId = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: org,
          code: `PC-${run}`,
          name: 'Junior',
          min_age: 4,
          max_age: 25,
          min_grade: 1,
          max_grade: 12,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    levelId = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: org, code: `L-${run}`, name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    principals.set('alice', await createStudent());
    principals.set('bob', await createStudent());
    principals.set('payer', await createStudent('PENDING_PAYMENT'));

    const built = await buildTestApp({
      env,
      // The practice limit is a system setting: read it from the database like production.
      dbSettings: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  const id = (who: string) => principals.get(who)?.userId ?? '';

  describe('notification centre', () => {
    it('returns only the caller’s notifications, newest first, with pagination', async () => {
      await notify(id('alice'), 'A1');
      await notify(id('alice'), 'A2', { category: 'RESULT' });
      await notify(id('bob'), 'B1');
      const response = await call('alice', 'GET', '/api/v1/student/notifications?limit=1&page=1');
      const body = response.json<{
        data: { title: string }[];
        meta: { pagination: { totalItems: number; totalPages: number } };
      }>();
      expect(response.statusCode).toBe(200);
      expect(body.data).toHaveLength(1);
      expect(body.meta.pagination.totalItems).toBe(2);
      expect(body.meta.pagination.totalPages).toBe(2);

      const filtered = await call('alice', 'GET', '/api/v1/student/notifications?category=RESULT');
      expect(filtered.json<{ data: { title: string }[] }>().data.map((n) => n.title)).toEqual([
        'A2',
      ]);
    });

    it('counts unread, marks one read idempotently and never drifts', async () => {
      const list = await call('bob', 'GET', '/api/v1/student/notifications');
      const first = list.json<{ data: { id: string }[] }>().data[0];
      expect(first).toBeDefined();
      const path = `/api/v1/student/notifications/${first?.id ?? ''}/read`;

      expect(
        (await call('bob', 'GET', '/api/v1/student/notifications/unread-count')).json(),
      ).toEqual({
        data: { unreadCount: 1 },
      });
      const once = await call('bob', 'PUT', path);
      const twice = await call('bob', 'PUT', path);
      expect(once.json()).toMatchObject({ data: { read: true, unreadCount: 0 } });
      expect(twice.json()).toMatchObject({ data: { read: true, unreadCount: 0 } });
    });

    it('treats another student’s notification as missing (404) and leaves it unread', async () => {
      const list = await call('alice', 'GET', '/api/v1/student/notifications?unreadOnly=true');
      const aliceItem = list.json<{ data: { id: string }[] }>().data[0];
      const response = await call(
        'bob',
        'PUT',
        `/api/v1/student/notifications/${aliceItem?.id ?? ''}/read`,
      );
      expect(response.statusCode).toBe(404);
      const after = await call('alice', 'GET', '/api/v1/student/notifications/unread-count');
      expect(after.json()).toEqual({ data: { unreadCount: 2 } });
    });

    it('marks all read and reports the updated count', async () => {
      const response = await call('alice', 'PUT', '/api/v1/student/notifications/read-all');
      expect(response.json()).toEqual({ data: { updated: 2, unreadCount: 0 } });
      const again = await call('alice', 'PUT', '/api/v1/student/notifications/read-all');
      expect(again.json()).toEqual({ data: { updated: 0, unreadCount: 0 } });
    });
  });

  describe('profile (R8, R9)', () => {
    it('returns the caller’s profile without secrets', async () => {
      const response = await call('alice', 'GET', '/api/v1/student/profile');
      expect(response.statusCode).toBe(200);
      const text = response.body;
      expect(text).not.toMatch(/password|hash|token/i);
      expect(response.json<{ data: { id: string; photo: unknown } }>().data).toMatchObject({
        id: id('alice'),
        photo: null,
      });
    });

    it('updates the address and refuses locked fields', async () => {
      const ok = await call('alice', 'PUT', '/api/v1/student/profile', { address: '9 Lake Road' });
      expect(ok.statusCode).toBe(200);
      expect(ok.json<{ data: { address: string } }>().data.address).toBe('9 Lake Road');

      const locked = await call('alice', 'PUT', '/api/v1/student/profile', {
        address: 'x',
        grade: 12,
        studentId: id('bob'),
      });
      expect(locked.statusCode).toBe(400);
      const profile = await call('alice', 'GET', '/api/v1/student/profile');
      expect(
        profile.json<{ data: { personal: { grade: { value: number } } } }>().data.personal.grade
          .value,
      ).toBe(8);
    });

    it('stores a photo, serves it only to its owner, and rejects fake images', async () => {
      const stored = await call('alice', 'PUT', '/api/v1/student/profile', {
        photo: { contentType: 'image/png', data: photoBase64 },
      });
      expect(stored.statusCode).toBe(200);
      const photo = stored.json<{ data: { photo: { url: string } | null } }>().data.photo;
      expect(photo?.url).toContain('/api/v1/student/profile/photo');

      const served = await call('alice', 'GET', '/api/v1/student/profile/photo');
      expect(served.statusCode).toBe(200);
      expect(served.headers['content-type']).toContain('image/png');
      expect((await call('bob', 'GET', '/api/v1/student/profile/photo')).statusCode).toBe(404);

      const fake = await call('alice', 'PUT', '/api/v1/student/profile', {
        photo: { contentType: 'image/png', data: Buffer.alloc(400, 65).toString('base64') },
      });
      expect(fake.statusCode).toBe(400);
    });

    it('rejects an email that another account uses with 409', async () => {
      const bobEmail = await database.db
        .selectFrom('users')
        .select('email')
        .where('id', '=', id('bob'))
        .executeTakeFirstOrThrow();
      const response = await call('alice', 'PUT', '/api/v1/student/profile', {
        email: bobEmail.email,
      });
      expect(response.statusCode).toBe(409);
    });

    it('marks a changed email unverified', async () => {
      const response = await call('alice', 'PUT', '/api/v1/student/profile', {
        email: `changed.${run}@example.com`,
      });
      expect(
        response.json<{ data: { contact: { emailVerified: boolean } } }>().data.contact
          .emailVerified,
      ).toBe(false);
    });
  });

  describe('dashboard (R18)', () => {
    it('offers Pay Now only to a student whose fee is pending', async () => {
      const pending = await call('payer', 'GET', '/api/v1/student/dashboard');
      expect(
        pending.json<{ data: { payment: { status: string; canPay: boolean } } }>().data.payment,
      ).toMatchObject({
        status: 'PENDING',
        canPay: true,
      });
      const active = await call('bob', 'GET', '/api/v1/student/dashboard');
      expect(active.json<{ data: { payment: { canPay: boolean } } }>().data.payment.canPay).toBe(
        false,
      );
    });

    it('uses the configured practice limit and counts the tests started today', async () => {
      await database.db
        .insertInto('system_settings' as never)
        .values({
          scope: 'ORGANIZATION',
          organization_id: org,
          key: 'practice.daily-limit',
          value: JSON.stringify({ limit: 5 }),
        })
        .execute();
      for (let index = 0; index < 3; index += 1) {
        await database.db
          .insertInto('practice_attempts')
          .values({
            organization_id: org,
            student_id: id('bob'),
            status: 'COMPLETED',
            completed_at: new Date(),
            score_percentage: '80',
          })
          .execute();
      }
      await database.db
        .insertInto('practice_attempts')
        .values({
          organization_id: org,
          student_id: id('bob'),
          status: 'COMPLETED',
          started_at: new Date(Date.now() - 3 * 86_400_000),
          completed_at: new Date(Date.now() - 3 * 86_400_000),
        })
        .execute();
      await database.db
        .insertInto('practice_attempts')
        .values({ organization_id: org, student_id: id('bob'), status: 'IN_PROGRESS' })
        .execute();
      const response = await call('bob', 'GET', '/api/v1/student/dashboard');
      expect(response.json<{ data: { practice: unknown } }>().data.practice).toEqual({
        // Three completed and one still in progress, all started today; the 3-day-old one is not.
        usedToday: 4,
        dailyLimit: 5,
        remainingToday: 1,
      });
    });

    it('shows Start Exam only for a registered student inside the window', async () => {
      const examId = (
        await database.db
          .insertInto('exams')
          .values({
            organization_id: org,
            category_id: categoryId,
            exam_level_id: levelId,
            code: `EX-${run}`,
            title: 'Winter Olympiad',
            status: 'PUBLISHED',
            starts_at: new Date(Date.now() - 600_000),
            ends_at: new Date(Date.now() + 3_600_000),
            duration_minutes: 60,
            total_marks: 100,
            published_at: new Date(),
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
      await database.db
        .insertInto('exam_registrations' as never)
        .values({
          organization_id: org,
          exam_id: examId,
          student_id: id('bob'),
          status: 'CONFIRMED',
          confirmed_at: new Date(),
        })
        .execute();

      type Upcoming = {
        data: {
          upcomingExam: {
            windowStatus: string;
            canStart: boolean;
            endsInSeconds: number;
            registrationStatus: string | null;
          };
        };
      };
      const registered = (await call('bob', 'GET', '/api/v1/student/dashboard')).json<Upcoming>()
        .data.upcomingExam;
      expect(registered).toMatchObject({
        windowStatus: 'OPEN',
        canStart: true,
        registrationStatus: 'CONFIRMED',
      });
      expect(registered.endsInSeconds).toBeGreaterThan(0);

      const unregistered = (
        await call('alice', 'GET', '/api/v1/student/dashboard')
      ).json<Upcoming>().data.upcomingExam;
      expect(unregistered).toMatchObject({
        windowStatus: 'OPEN',
        canStart: false,
        registrationStatus: null,
      });
    });

    it('returns empty sections for a student with no data and never another student’s data', async () => {
      const response = await call('payer', 'GET', '/api/v1/student/dashboard');
      const data = response.json<{
        data: { latestResult: unknown; leaderboard: unknown; notifications: unknown[] };
      }>().data;
      expect(data.latestResult).toBeNull();
      expect(data.leaderboard).toBeNull();
      expect(data.notifications).toEqual([]);
    });
  });
});
