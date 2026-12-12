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
import { BroadcastProcessor, ExamRemindersService } from '../../src/modules/broadcasts/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Broadcast announcements and exam reminders against PostgreSQL. Set TEST_DATABASE_URL. The suite
 * runs in order.
 *
 * Other suites run delivery jobs on the same database. So that they never pick up this suite's
 * emails and messages, the jobs here run on a clock far in the future (their notifications are
 * then not due for anyone else), and delivery outcomes are written directly.
 */
const url = process.env.TEST_DATABASE_URL;
const BROADCASTS = '/api/v1/admin/broadcasts';
const REMINDERS = '/api/v1/admin/exam-reminders/settings';
const EMAIL_TEMPLATES = '/api/v1/admin/email-templates';
const SMS_TEMPLATES = '/api/v1/admin/sms-templates';
const CHANNELS = '/api/v1/admin/notification-channels';
const HOUR = 3_600_000;
const FAR = 5 * 365 * 24 * HOUR;

interface Envelope<T> {
  data: T;
  meta?: { pagination: { totalItems: number } };
}

interface Summary {
  broadcastId: string;
  reference: string;
  title: string;
  targetType: string;
  channels: string[];
  sendMode: string;
  scheduledAt: string | null;
  status: string;
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  pendingCount: number;
  allowedActions: string[];
}

interface Broadcast extends Summary {
  message: string;
  targets: {
    schools: { id: string }[];
    categories: { id: string }[];
    examLevels: { id: string }[];
  };
  timeZone: string;
  scheduledDate: string | null;
  scheduledTime: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
}

interface Preview {
  totalEligible: number;
  channels: { channel: string; eligible: number; ready: boolean; issue: string | null }[];
}

interface Statistics {
  totalRecipients: number;
  recipientsResolved: boolean;
  totals: {
    total: number;
    successful: number;
    failed: number;
    pending: number;
    deliveryRate: number | null;
    failureRate: number | null;
  };
  email: {
    total: number;
    queued: number;
    sent: number;
    delivered: number;
    failed: number;
    skipped: number;
  } | null;
  sms: {
    total: number;
    queued: number;
    sent: number;
    delivered: number;
    failed: number;
    skipped: number;
  } | null;
  inApp: { created: number; read: number; unread: number } | null;
}

describe.skipIf(!url)('Broadcast announcements API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;
  let clock = Date.now() + FAR;

  const call = (method: string, who: string | null, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      ...(payload === undefined ? {} : { payload }),
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const id = (key: string) => ids[key] ?? '';

  async function createUser(role: Role, organizationId: string, key: string): Promise<string> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        display_name: `${key} ${run}`,
        email: `bc.${run}.${n}@example.com`,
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
    principals.set(key, {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant:
        role === ROLES.STUDENT
          ? null
          : { organizationId, schoolId: role === ROLES.SCHOOL_ADMIN ? randomUUID() : null },
      expiresAt: new Date(Date.now() + HOUR),
    });
    ids[key] = user.id;
    return user.id;
  }

  async function createStudent(
    key: string,
    organizationId: string,
    schoolId: string | null,
    categoryId: string,
  ) {
    const userId = await createUser(ROLES.STUDENT, organizationId, key);
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: userId,
        organization_id: organizationId,
        school_id: schoolId,
        school_name_other: schoolId ? null : 'Some Other School',
        full_name: `Student ${key}`,
        date_of_birth: '2016-04-10',
        age_at_registration: 10,
        grade: 5,
        gender: 'PREFER_NOT_TO_SAY',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        category_id: categoryId,
        category_status: 'ASSIGNED',
        category_review_reason: null,
      })
      .execute();
    return userId;
  }

  const one = async (query: ReturnType<typeof sql<{ id: string }>>) => {
    const { rows } = await query.execute(database.db);
    return rows[0]?.id ?? '';
  };

  const processor = () =>
    new BroadcastProcessor({
      db: database.db,
      audit: app.deps.audit,
      logger: pino({ level: 'silent' }),
      smsMaxAttempts: 3,
      now: () => new Date(clock),
    });

  async function process() {
    let guard = 0;
    while ((await processor().runOnce()) && guard < 20) guard += 1;
  }

  const body = (overrides: Record<string, unknown> = {}) => ({
    title: 'Upcoming examination announcement',
    message: 'Level 1 examination will be conducted next week.',
    targetType: 'ALL',
    channels: ['IN_APP'],
    sendMode: 'IMMEDIATE',
    ...overrides,
  });

  const get = async (broadcastId: string) =>
    data<Broadcast>(await call('GET', 'portalAdmin', `${BROADCASTS}/${broadcastId}`));
  const statistics = async (broadcastId: string) =>
    data<Statistics>(await call('GET', 'portalAdmin', `${BROADCASTS}/${broadcastId}/statistics`));

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);

    await createUser(ROLES.PORTAL_ADMIN, orgA, 'portalAdmin');
    await createUser(ROLES.PORTAL_ADMIN, orgB, 'portalAdminB');
    await createUser(ROLES.ORGANIZATION_ADMIN, orgA, 'orgAdmin');
    await createUser(ROLES.SCHOOL_ADMIN, orgA, 'schoolAdmin');

    for (const [key, org] of [
      ['school1', orgA],
      ['school2', orgA],
      ['schoolB', orgB],
    ] as const) {
      ids[key] = await one(sql<{ id: string }>`
        insert into schools (organization_id, name, is_active)
        values (${org}, ${`${key} ${run}`}, true) returning id`);
    }
    for (const [key, org] of [
      ['junior', orgA],
      ['senior', orgA],
      ['categoryB', orgB],
    ] as const) {
      ids[key] = await one(sql<{ id: string }>`
        insert into student_categories
          (organization_id, code, name, min_age, max_age, min_grade, max_grade, priority)
        values (${org}, ${`${key}-${run}`}, ${`Category ${key}`}, 5, 18, 1, 12, 1) returning id`);
    }
    ids.level1 = await one(sql<{ id: string }>`
      insert into exam_levels (organization_id, code, name, sequence)
      values (${orgA}, ${`L1-${run}`}, 'Level 1', 1) returning id`);
    ids.level2 = await one(sql<{ id: string }>`
      insert into exam_levels (organization_id, code, name, sequence)
      values (${orgA}, ${`L2-${run}`}, 'Level 2', 2) returning id`);

    // Four active students in A (s1, s2 in school 1; s1, s3 junior), one suspended, one in B.
    await createStudent('s1', orgA, id('school1'), id('junior'));
    await createStudent('s2', orgA, id('school1'), id('senior'));
    await createStudent('s3', orgA, id('school2'), id('junior'));
    await createStudent('s4', orgA, null, id('senior'));
    await createStudent('suspended', orgA, id('school1'), id('junior'));
    await database.db
      .updateTable('users')
      .set({ status: 'SUSPENDED' })
      .where('id', '=', id('suspended'))
      .execute();
    await createStudent('other', orgB, id('schoolB'), id('categoryB'));

    // An exam of level 1, starting in 30 hours; s1 and s2 are registered, s3 cancelled.
    ids.exam = await one(sql<{ id: string }>`
      insert into exams (organization_id, category_id, exam_level_id, code, title, status,
        starts_at, ends_at, duration_minutes, total_marks, published_at)
      values (${orgA}, ${id('junior')}, ${id('level1')}, ${`EX-${run}`}, 'Level 1 Exam',
        'PUBLISHED', ${new Date(clock + 30 * HOUR)}, ${new Date(clock + 32 * HOUR)}, 60, 100, now())
      returning id`);
    for (const [student, status] of [
      ['s1', 'CONFIRMED'],
      ['s2', 'CONFIRMED'],
      ['s3', 'CANCELLED'],
    ] as const) {
      await sql`
        insert into exam_registrations
          (organization_id, exam_id, student_id, status, confirmed_at, cancelled_at)
        values (${orgA}, ${id('exam')}, ${id(student)}, ${status},
          ${status === 'CONFIRMED' ? new Date() : null}, ${status === 'CANCELLED' ? new Date() : null})
      `.execute(database.db);
    }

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

  // --- access and options -------------------------------------------------------------------

  it('is for Portal Admins only', async () => {
    expect((await call('GET', null, BROADCASTS)).statusCode).toBe(401);
    for (const who of ['orgAdmin', 'schoolAdmin', 's1']) {
      expect((await call('GET', who, BROADCASTS)).statusCode, who).toBe(403);
      expect((await call('GET', who, `${BROADCASTS}/target-options`)).statusCode, who).toBe(403);
      expect((await call('POST', who, BROADCASTS, body())).statusCode, who).toBe(403);
      expect(
        (
          await call('POST', who, `${BROADCASTS}/preview`, {
            targetType: 'ALL',
            channels: ['IN_APP'],
          })
        ).statusCode,
        who,
      ).toBe(403);
      expect((await call('GET', who, REMINDERS)).statusCode, who).toBe(403);
    }
    const options = data<{
      targetTypes: { code: string }[];
      channels: { code: string }[];
      schools: { id: string }[];
      categories: { id: string }[];
      examLevels: { id: string }[];
      timeZone: string;
    }>(await call('GET', 'portalAdmin', `${BROADCASTS}/target-options`));
    expect(options.targetTypes.map((item) => item.code)).toEqual([
      'ALL',
      'SCHOOL',
      'CATEGORY',
      'LEVEL',
      'COMBINATION',
    ]);
    expect(options.channels.map((item) => item.code)).toEqual(['EMAIL', 'SMS', 'IN_APP']);
    expect(options.schools.map((item) => item.id).sort()).toEqual(
      [id('school1'), id('school2')].sort(),
    );
    expect(options.categories).toHaveLength(2);
    expect(options.examLevels.map((item) => item.id)).toEqual([id('level1'), id('level2')]);
    expect(options.timeZone).not.toBe('');
  });

  // --- preview ------------------------------------------------------------------------------

  it('previews the audience as counts, resolved by the backend', async () => {
    const preview = async (
      targeting: Record<string, unknown>,
      channels = ['EMAIL', 'SMS', 'IN_APP'],
    ) => {
      const response = await call('POST', 'portalAdmin', `${BROADCASTS}/preview`, {
        ...targeting,
        channels,
      });
      return { preview: data<Preview>(response), raw: response.body };
    };
    const all = await preview({ targetType: 'ALL' });
    expect(all.preview.totalEligible).toBe(4);
    expect(all.preview.channels.map((item) => [item.channel, item.eligible, item.ready])).toEqual([
      ['EMAIL', 4, false],
      ['SMS', 4, false],
      ['IN_APP', 4, true],
    ]);
    expect(all.preview.channels[0]?.issue).toContain('No active email template');
    // Counts only: no student, name, address or number.
    expect(Object.keys(all.preview).sort()).toEqual(['channels', 'generatedAt', 'totalEligible']);
    for (const key of ['s1', 's2', 's3', 's4']) expect(all.raw).not.toContain(id(key));
    expect(all.raw).not.toContain('@example.com');

    const count = async (targeting: Record<string, unknown>) =>
      (await preview(targeting, ['IN_APP'])).preview.totalEligible;
    expect(await count({ targetType: 'SCHOOL', schoolIds: [id('school1')] })).toBe(2);
    expect(await count({ targetType: 'CATEGORY', categoryIds: [id('junior')] })).toBe(2);
    // Level: students with a registration that is not cancelled for an exam of the level.
    expect(await count({ targetType: 'LEVEL', examLevelIds: [id('level1')] })).toBe(2);
    expect(await count({ targetType: 'LEVEL', examLevelIds: [id('level2')] })).toBe(0);
    expect(
      await count({
        targetType: 'COMBINATION',
        schoolIds: [id('school1')],
        categoryIds: [id('junior')],
      }),
    ).toBe(1);

    const invalid = [
      { targetType: 'SCHOOL' },
      { targetType: 'ALL', schoolIds: [id('school1')] },
      { targetType: 'COMBINATION', schoolIds: [id('school1')] },
      // Another organization's school.
      { targetType: 'SCHOOL', schoolIds: [id('schoolB')] },
    ];
    for (const targeting of invalid) {
      const response = await call('POST', 'portalAdmin', `${BROADCASTS}/preview`, {
        ...targeting,
        channels: ['IN_APP'],
      });
      expect(response.statusCode, JSON.stringify(targeting)).toBe(400);
    }
    expect(
      (
        await call('POST', 'portalAdmin', `${BROADCASTS}/preview`, {
          targetType: 'ALL',
          channels: [],
        })
      ).statusCode,
    ).toBe(400);
  });

  // --- send now -----------------------------------------------------------------------------

  it('validates a broadcast again when it is submitted', async () => {
    const cases: Record<string, unknown>[] = [
      body({ title: '  ' }),
      body({ message: '' }),
      body({ channels: [] }),
      body({ targetType: 'SCHOOL' }),
      body({ targetType: 'LEVEL', examLevelIds: [id('level2')] }),
      body({ sendMode: 'SCHEDULED' }),
      body({ sendMode: 'SCHEDULED', scheduledDate: '2020-01-01', scheduledTime: '10:00' }),
      body({ scheduledDate: '2099-01-01', scheduledTime: '10:00' }),
      body({ recipients: [id('s1')] }),
    ];
    for (const payload of cases) {
      const response = await call('POST', 'portalAdmin', BROADCASTS, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(data<Summary[]>(await call('GET', 'portalAdmin', BROADCASTS))).toEqual([]);
  });

  it('sends an immediate broadcast once, even when it is submitted twice', async () => {
    const clientRequestId = randomUUID();
    const payload = body({ channels: ['IN_APP', 'EMAIL'], clientRequestId });
    const created = data<Broadcast>(await call('POST', 'portalAdmin', BROADCASTS, payload), 201);
    ids.now = created.broadcastId;
    expect(created).toMatchObject({
      status: 'PROCESSING',
      sendMode: 'IMMEDIATE',
      scheduledAt: null,
      totalRecipients: 4,
      channels: ['EMAIL', 'IN_APP'],
      allowedActions: [],
    });
    expect(created.reference).toMatch(/^BC-\d+$/);
    const again = data<Broadcast>(await call('POST', 'portalAdmin', BROADCASTS, payload), 200);
    expect(again.broadcastId).toBe(created.broadcastId);
    expect(data<Summary[]>(await call('GET', 'portalAdmin', BROADCASTS))).toHaveLength(1);
    expect((await statistics(id('now'))).recipientsResolved).toBe(false);

    await process();
    // A second run finds nothing new and sends nothing again.
    await process();
    const done = await get(id('now'));
    // No email template: every email was skipped, so nothing is pending and it is complete.
    expect(done).toMatchObject({
      status: 'COMPLETED',
      totalRecipients: 4,
      sentCount: 4,
      failedCount: 4,
      pendingCount: 0,
    });
    expect(done.completedAt).not.toBeNull();
    const stats = await statistics(id('now'));
    expect(stats).toMatchObject({
      recipientsResolved: true,
      totals: { total: 8, successful: 4, failed: 4, pending: 0, deliveryRate: 50, failureRate: 50 },
      email: { total: 4, skipped: 4, failed: 4, sent: 0 },
      sms: null,
      inApp: { created: 4, read: 0, unread: 4 },
    });

    const notifications = await database.db
      .selectFrom('notifications')
      .select(['user_id', 'category', 'title', 'message'])
      .where('organization_id', '=', orgA)
      .where('category', '=', 'ANNOUNCEMENT')
      .execute();
    expect(notifications.map((row) => row.user_id).sort()).toEqual(
      ['s1', 's2', 's3', 's4'].map(id).sort(),
    );
    expect(notifications[0]).toMatchObject({
      title: 'Upcoming examination announcement',
      message: 'Level 1 examination will be conducted next week.',
    });
    // The student sees it in the notification centre and reading it shows in the statistics.
    const inbox = data<{ id: string; category: string }[]>(
      await call('GET', 's1', '/api/v1/student/notifications'),
    );
    expect(inbox[0]?.category).toBe('ANNOUNCEMENT');
    await database.db
      .updateTable('notifications')
      .set({ read_at: new Date() })
      .where('user_id', '=', id('s1'))
      .execute();
    expect((await statistics(id('now'))).inApp).toEqual({ created: 4, read: 1, unread: 3 });
    expect(auditEvents.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'broadcasts.broadcast.created',
        'broadcasts.broadcast.processed',
        'broadcasts.broadcast.completed',
      ]),
    );
  });

  it('lists failed deliveries with the reason and masked contacts', async () => {
    const response = await call(
      'GET',
      'portalAdmin',
      `${BROADCASTS}/${id('now')}/failed-deliveries`,
    );
    const failed =
      data<
        { studentName: string; channel: string; recipient: string; state: string; reason: string }[]
      >(response);
    expect(failed).toHaveLength(4);
    expect(failed[0]).toMatchObject({ channel: 'EMAIL', state: 'SKIPPED' });
    expect(failed[0]?.reason).toContain('No active template');
    expect(response.body).not.toContain(`bc.${run}`);
    expect(response.json<Envelope<unknown>>().meta?.pagination.totalItems).toBe(4);
    expect(
      data<unknown[]>(
        await call(
          'GET',
          'portalAdmin',
          `${BROADCASTS}/${id('now')}/failed-deliveries?channel=SMS`,
        ),
      ),
    ).toEqual([]);
  });

  // --- email and SMS through the notification services --------------------------------------

  it('queues email and SMS through the notification services and reports their status', async () => {
    const emailTemplate = data<{ id: string }>(
      await call('POST', 'portalAdmin', EMAIL_TEMPLATES, {
        templateName: `Announcement ${run}`,
        eventType: 'BROADCAST_ANNOUNCEMENT',
        language: 'en',
        subject: '{{title}}',
        htmlBody: '<h1>{{title}}</h1><p>Hello {{studentName}},</p><p>{{message}}</p>',
        textBody: 'Hello {{studentName}}, {{message}} ({{title}})',
      }),
      201,
    );
    data(
      await call('PATCH', 'portalAdmin', `${EMAIL_TEMPLATES}/${emailTemplate.id}/status`, {
        status: 'ACTIVE',
      }),
    );
    const smsTemplate = data<{ id: string }>(
      await call('POST', 'portalAdmin', SMS_TEMPLATES, {
        eventType: 'BROADCAST_ANNOUNCEMENT',
        language: 'en',
        templateText: '{{title}}: {{message}}',
        dltTemplateId: '1107160000000054321',
      }),
      201,
    );
    data(
      await call('PATCH', 'portalAdmin', `${SMS_TEMPLATES}/${smsTemplate.id}/status`, {
        status: 'ACTIVE',
      }),
    );
    data(
      await call('PUT', 'portalAdmin', CHANNELS, {
        sms: { enabled: true, senderId: 'OESEXM', dltEntityId: '1101234567890' },
        whatsapp: { enabled: false },
      }),
    );
    // s2 opted out of SMS.
    data(
      await call('PUT', 's2', '/api/v1/student/notification-preferences', {
        sms: false,
        whatsapp: true,
        email: true,
        promotional: false,
      }),
    );
    const preview = data<Preview>(
      await call('POST', 'portalAdmin', `${BROADCASTS}/preview`, {
        targetType: 'SCHOOL',
        schoolIds: [id('school1')],
        channels: ['EMAIL', 'SMS'],
      }),
    );
    expect(preview.channels.map((item) => [item.channel, item.eligible, item.ready])).toEqual([
      ['EMAIL', 2, true],
      ['SMS', 1, true],
    ]);

    const created = data<Broadcast>(
      await call(
        'POST',
        'portalAdmin',
        BROADCASTS,
        body({ targetType: 'SCHOOL', schoolIds: [id('school1')], channels: ['EMAIL', 'SMS'] }),
      ),
      201,
    );
    ids.multi = created.broadcastId;
    expect(created.targets.schools.map((item) => item.id)).toEqual([id('school1')]);
    await process();
    const queued = await statistics(id('multi'));
    expect(queued).toMatchObject({
      totalRecipients: 2,
      totals: { total: 4, successful: 0, failed: 1, pending: 3 },
      email: { total: 2, queued: 2 },
      sms: { total: 2, queued: 1, skipped: 1 },
      inApp: null,
    });
    // Deliveries are still waiting in the queues: not complete yet.
    expect((await get(id('multi'))).status).toBe('PROCESSING');

    const emails = await database.db
      .selectFrom('email_notifications')
      .select(['id', 'recipient_user_id', 'subject', 'reference_module', 'reference_id'])
      .where('organization_id', '=', orgA)
      .where('reference_id', '=', id('multi'))
      .execute();
    expect(emails).toHaveLength(2);
    expect(emails[0]).toMatchObject({
      subject: 'Upcoming examination announcement',
      reference_module: 'broadcasts',
    });
    const messages = await database.db
      .selectFrom('message_notifications')
      .select(['id', 'recipient_user_id', 'event_type'])
      .where('organization_id', '=', orgA)
      .where('reference_id', '=', id('multi'))
      .execute();
    expect(messages.map((row) => row.recipient_user_id)).toEqual([id('s1')]);

    // The delivery services report: one email delivered, one bounced, the SMS delivered.
    const [first, second] = emails;
    await sql`update email_notifications set status = 'DELIVERED', sent_at = now(), delivered_at = now() where id = ${first?.id ?? ''}`.execute(
      database.db,
    );
    await sql`update email_notifications set status = 'BOUNCED', failure_code = 'bounced', failure_reason = 'The address does not exist.' where id = ${second?.id ?? ''}`.execute(
      database.db,
    );
    await sql`update message_notifications set status = 'DELIVERED', sent_at = now(), delivered_at = now() where id = ${messages[0]?.id ?? ''}`.execute(
      database.db,
    );
    await process();
    const done = await get(id('multi'));
    expect(done).toMatchObject({
      status: 'COMPLETED',
      sentCount: 2,
      deliveredCount: 2,
      failedCount: 2,
    });
    const stats = await statistics(id('multi'));
    expect(stats.totals).toMatchObject({
      total: 4,
      successful: 2,
      failed: 2,
      pending: 0,
      deliveryRate: 50,
    });
    expect(stats.email).toMatchObject({ sent: 1, delivered: 1, failed: 1, skipped: 0 });
    expect(stats.sms).toMatchObject({ sent: 1, delivered: 1, failed: 1, skipped: 1 });

    const failed = data<
      {
        channel: string;
        state: string;
        reason: string;
        emailNotificationId: string | null;
        notificationStatus: string | null;
      }[]
    >(await call('GET', 'portalAdmin', `${BROADCASTS}/${id('multi')}/failed-deliveries`));
    expect(failed.map((item) => [item.channel, item.state]).sort()).toEqual([
      ['EMAIL', 'FAILED'],
      ['SMS', 'SKIPPED'],
    ]);
    const bounced = failed.find((item) => item.channel === 'EMAIL');
    expect(bounced).toMatchObject({
      reason: 'The address does not exist.',
      notificationStatus: 'BOUNCED',
      emailNotificationId: second?.id,
    });
    expect(failed.find((item) => item.channel === 'SMS')?.reason).toContain('opted out');
  });

  // --- scheduling ---------------------------------------------------------------------------

  it('schedules in the organization time zone, and lets a scheduled broadcast be changed', async () => {
    const scheduled = data<Broadcast>(
      await call(
        'POST',
        'portalAdmin',
        BROADCASTS,
        body({ sendMode: 'SCHEDULED', scheduledDate: '2099-03-01', scheduledTime: '10:30' }),
      ),
      201,
    );
    ids.later = scheduled.broadcastId;
    expect(scheduled).toMatchObject({
      status: 'SCHEDULED',
      sendMode: 'SCHEDULED',
      scheduledDate: '2099-03-01',
      scheduledTime: '10:30',
      totalRecipients: 4,
      allowedActions: ['EDIT', 'CANCEL'],
    });
    const { rows } = await sql<{ at: Date }>`
      select ('2099-03-01 10:30'::timestamp at time zone ${scheduled.timeZone}) as at
    `.execute(database.db);
    expect(scheduled.scheduledAt).toBe(rows[0]?.at.toISOString());

    // Not due on this clock: nothing happens.
    clock = Date.now() + FAR;
    await process();
    expect((await get(id('later'))).status).toBe('SCHEDULED');

    const change = {
      title: 'Changed title',
      message: 'Changed message',
      targetType: 'CATEGORY',
      categoryIds: [id('junior')],
      channels: ['IN_APP'],
      scheduledDate: '2099-03-02',
      scheduledTime: '09:00',
    };
    expect((await call('PUT', 'orgAdmin', `${BROADCASTS}/${id('later')}`, change)).statusCode).toBe(
      403,
    );
    expect(
      (
        await call('PUT', 'portalAdmin', `${BROADCASTS}/${id('later')}`, {
          ...change,
          scheduledDate: '2020-01-01',
        })
      ).statusCode,
    ).toBe(400);
    const updated = data<Broadcast>(
      await call('PUT', 'portalAdmin', `${BROADCASTS}/${id('later')}`, change),
    );
    expect(updated).toMatchObject({
      title: 'Changed title',
      targetType: 'CATEGORY',
      scheduledDate: '2099-03-02',
      scheduledTime: '09:00',
      totalRecipients: 2,
      status: 'SCHEDULED',
    });
    // A broadcast that was sent cannot be changed or cancelled.
    expect(
      (await call('PUT', 'portalAdmin', `${BROADCASTS}/${id('now')}`, change)).statusCode,
    ).toBe(409);
    expect(
      (await call('POST', 'portalAdmin', `${BROADCASTS}/${id('now')}/cancel`, {})).statusCode,
    ).toBe(409);

    // Its time comes: the audience is worked out then, from the changed criteria.
    clock = Date.parse(updated.scheduledAt ?? '') + 60_000;
    await process();
    const sent = await get(id('later'));
    expect(sent).toMatchObject({
      status: 'COMPLETED',
      totalRecipients: 2,
      sentCount: 2,
      allowedActions: [],
    });
    const recipients = await database.db
      .selectFrom('broadcast_recipients')
      .select('user_id')
      .where('broadcast_id', '=', id('later'))
      .execute();
    expect(recipients.map((row) => row.user_id).sort()).toEqual([id('s1'), id('s3')].sort());
    clock = Date.now() + FAR;
  });

  it('cancels a scheduled broadcast before it starts, and never sends it', async () => {
    const scheduled = data<Broadcast>(
      await call(
        'POST',
        'portalAdmin',
        BROADCASTS,
        body({ sendMode: 'SCHEDULED', scheduledDate: '2099-04-01', scheduledTime: '08:00' }),
      ),
      201,
    );
    ids.cancelled = scheduled.broadcastId;
    const path = `${BROADCASTS}/${scheduled.broadcastId}/cancel`;
    expect((await call('POST', 'orgAdmin', path, {})).statusCode).toBe(403);
    expect((await call('POST', 'portalAdminB', path, {})).statusCode).toBe(404);
    const cancelled = data<Broadcast>(await call('POST', 'portalAdmin', path, {}));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', allowedActions: [] });
    expect(cancelled.cancelledAt).not.toBeNull();
    // Cancelling again is harmless.
    expect(data<Broadcast>(await call('POST', 'portalAdmin', path, {})).status).toBe('CANCELLED');
    clock = Date.parse(scheduled.scheduledAt ?? '') + HOUR;
    await process();
    clock = Date.now() + FAR;
    expect((await get(id('cancelled'))).status).toBe('CANCELLED');
    expect(
      await database.db
        .selectFrom('broadcast_recipients')
        .select('id')
        .where('broadcast_id', '=', id('cancelled'))
        .execute(),
    ).toEqual([]);
    expect(auditEvents.some((event) => event.action === 'broadcasts.broadcast.cancelled')).toBe(
      true,
    );
  });

  // --- list ---------------------------------------------------------------------------------

  it('lists with search, filters and paging, per organization', async () => {
    const list = async (query = '') => {
      const response = await call('GET', 'portalAdmin', `${BROADCASTS}${query}`);
      return {
        items: data<Summary[]>(response),
        total: response.json<Envelope<unknown>>().meta?.pagination.totalItems,
      };
    };
    expect((await list('?page=1&pageSize=20&status=ALL')).total).toBe(4);
    expect((await list('?status=COMPLETED')).total).toBe(3);
    expect((await list('?status=CANCELLED')).items.map((item) => item.broadcastId)).toEqual([
      id('cancelled'),
    ]);
    expect((await list('?channel=SMS')).items.map((item) => item.broadcastId)).toEqual([
      id('multi'),
    ]);
    expect((await list('?targetType=CATEGORY')).items.map((item) => item.broadcastId)).toEqual([
      id('later'),
    ]);
    expect((await list('?q=changed')).items.map((item) => item.broadcastId)).toEqual([id('later')]);
    expect(
      (await list('?from=2099-03-01&to=2099-03-31')).items.map((item) => item.broadcastId),
    ).toEqual([id('later')]);
    const page = await list('?pageSize=1&page=2');
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(4);
    expect((await call('GET', 'portalAdmin', `${BROADCASTS}?status=NOPE`)).statusCode).toBe(400);

    expect(data<Summary[]>(await call('GET', 'portalAdminB', BROADCASTS))).toEqual([]);
    for (const suffix of ['', '/statistics', '/failed-deliveries']) {
      expect(
        (await call('GET', 'portalAdminB', `${BROADCASTS}/${id('now')}${suffix}`)).statusCode,
        suffix,
      ).toBe(404);
    }
  });

  // --- exam reminders -----------------------------------------------------------------------

  it('configures reminder intervals and sends each reminder once', async () => {
    const initial = data<{ enabled: boolean; intervalsHours: number[]; channels: string[] }>(
      await call('GET', 'portalAdmin', REMINDERS),
    );
    expect(initial).toMatchObject({ enabled: false, intervalsHours: [], channels: [] });
    for (const payload of [
      { enabled: true, intervalsHours: [], channels: ['IN_APP'] },
      { enabled: true, intervalsHours: [24], channels: [] },
      { enabled: true, intervalsHours: [24, 24], channels: ['IN_APP'] },
      { enabled: true, intervalsHours: [0], channels: ['IN_APP'] },
      { enabled: true, intervalsHours: [1, 2, 3, 4, 5, 6], channels: ['IN_APP'] },
    ]) {
      expect(
        (await call('PUT', 'portalAdmin', REMINDERS, payload)).statusCode,
        JSON.stringify(payload),
      ).toBe(400);
    }
    expect(
      (
        await call('PUT', 'orgAdmin', REMINDERS, {
          enabled: true,
          intervalsHours: [24],
          channels: ['IN_APP'],
        })
      ).statusCode,
    ).toBe(403);
    const saved = data<{
      enabled: boolean;
      intervalsHours: number[];
      channels: string[];
      updatedBy: string | null;
    }>(
      await call('PUT', 'portalAdmin', REMINDERS, {
        enabled: true,
        intervalsHours: [2, 72, 24],
        channels: ['IN_APP', 'EMAIL'],
      }),
    );
    expect(saved).toMatchObject({
      enabled: true,
      intervalsHours: [72, 24, 2],
      channels: ['EMAIL', 'IN_APP'],
    });
    expect(saved.updatedBy).not.toBeNull();

    const reminders = (now: number) =>
      new ExamRemindersService({
        db: database.db,
        audit: app.deps.audit,
        logger: pino({ level: 'silent' }),
        timeZone: 'Asia/Kolkata',
        smsMaxAttempts: 3,
        now: () => new Date(now),
      });
    const sent = () =>
      database.db
        .selectFrom('notifications')
        .select(['user_id', 'title', 'message'])
        .where('organization_id', '=', orgA)
        .where('category', '=', 'EXAM_REMINDER')
        .execute();
    const exam = await database.db
      .selectFrom('exams')
      .select('starts_at')
      .where('id', '=', id('exam'))
      .executeTakeFirstOrThrow();
    const startsAt = (exam.starts_at ?? new Date()).getTime();

    // 30 hours ahead: the 72-hour reminder is due, nothing shorter.
    expect(await reminders(startsAt - 30 * HOUR).runOnce()).toBe(true);
    expect(await reminders(startsAt - 30 * HOUR).runOnce()).toBe(false);
    const first = await sent();
    // Confirmed registrations only: not the cancelled one, not unregistered students.
    expect(first.map((row) => row.user_id).sort()).toEqual([id('s1'), id('s2')].sort());
    expect(first[0]?.title).toBe('Reminder: Level 1 Exam');
    expect(first[0]?.message).toContain('3 days');

    // 1 hour ahead: 24 and 2 are both due; only the shortest is sent.
    expect(await reminders(startsAt - HOUR).runOnce()).toBe(true);
    expect(await reminders(startsAt - HOUR).runOnce()).toBe(false);
    expect(await sent()).toHaveLength(4);
    const dispatches = await database.db
      .selectFrom('exam_reminder_dispatches')
      .select(['interval_hours', 'outcome', 'recipients'])
      .where('exam_id', '=', id('exam'))
      .orderBy('interval_hours')
      .execute();
    expect(dispatches).toEqual([
      { interval_hours: 2, outcome: 'SENT', recipients: 2 },
      { interval_hours: 24, outcome: 'SUPERSEDED', recipients: 0 },
      { interval_hours: 72, outcome: 'SENT', recipients: 2 },
    ]);
    // After the exam started nothing more is sent.
    expect(await reminders(startsAt + HOUR).runOnce()).toBe(false);

    // Switched off: a rescheduled exam is not reminded.
    data(
      await call('PUT', 'portalAdmin', REMINDERS, {
        enabled: false,
        intervalsHours: [24],
        channels: ['IN_APP'],
      }),
    );
    await database.db
      .updateTable('exams')
      .set({ starts_at: new Date(startsAt + 48 * HOUR), ends_at: new Date(startsAt + 50 * HOUR) })
      .where('id', '=', id('exam'))
      .execute();
    expect(await reminders(startsAt + 47 * HOUR).runOnce()).toBe(false);
    // Switched on again: the new start time gets its own reminder.
    data(
      await call('PUT', 'portalAdmin', REMINDERS, {
        enabled: true,
        intervalsHours: [24],
        channels: ['IN_APP'],
      }),
    );
    expect(await reminders(startsAt + 47 * HOUR).runOnce()).toBe(true);
    expect(await sent()).toHaveLength(6);
    data(
      await call('PUT', 'portalAdmin', REMINDERS, {
        enabled: false,
        intervalsHours: [],
        channels: [],
      }),
    );
  });
});
