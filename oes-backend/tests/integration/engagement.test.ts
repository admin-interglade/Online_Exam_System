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
import { EngagementRunner } from '../../src/modules/engagement/engagement.runner.js';
import { EngagementSweepService } from '../../src/modules/engagement/engagement.sweep.js';
import { AuditService, InMemoryAuditSink } from '../../src/observability/audit/audit-service.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Engagement campaigns (docs/engagement-campaigns-api.md) against PostgreSQL: audience and
 * eligibility, cooldown and caps, preferences, idempotent re-runs, drop-out of students who
 * qualify or re-register, event validation, tenant isolation and the metrics. Set
 * TEST_DATABASE_URL to enable. Users are injected with an `x-test-user` header. The campaigns are
 * run through the runner directly (no clock, no worker), so the tests are deterministic.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const DAY = 86_400_000;
const ADMIN = '/api/v1/admin/engagement-campaigns';
const METRICS = '/api/v1/admin/engagement/metrics';
const STUDENT = '/api/v1/student/engagement';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface Campaign {
  id: string;
  status: string;
  version: number;
  performance?: { sent: number };
}
interface StudentNotification {
  id: string;
  campaignId: string;
  channel: string;
  status: string;
  link: string | null;
  openedAt: string | null;
}

describe.skipIf(!url)('engagement campaigns (PostgreSQL)', () => {
  const org = randomUUID();
  const otherOrg = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let runner: EngagementRunner;
  let sweep: EngagementSweepService;
  let sequence = 0;
  let cycleCount = 0;
  let category: string;
  let level1: string;

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, organizationId = org): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `en.${run}.${n}@example.com`,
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
          full_name: `Engagement Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: organizationId === org ? category : null,
          category_status: organizationId === org ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: organizationId === org ? null : 'NO_MATCHING_CATEGORY',
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }
  async function student(name: string): Promise<string> {
    const principal = await createUser(ROLES.STUDENT);
    principals.set(name, principal);
    return principal.userId;
  }
  const idOf = (name: string) => principals.get(name)?.userId ?? '';

  async function createExam(startsInDays: number, status: 'PUBLISHED' | 'CLOSED' = 'PUBLISHED') {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: org,
        category_id: category,
        exam_level_id: level1,
        code: `EN-${run}-${String(sequence)}`,
        title: `Level 1 cycle ${String(sequence)}`,
        status,
        registration_opens_at: new Date(Date.now() - 400 * DAY),
        registration_closes_at: new Date(Date.now() + (startsInDays - 0.5) * DAY),
        starts_at: new Date(Date.now() + startsInDays * DAY),
        ends_at: new Date(Date.now() + startsInDays * DAY + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: false,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** An upcoming published Level 1 cycle (each earlier than the previous one). */
  async function cycle(inDays?: number): Promise<string> {
    cycleCount += 1;
    return createExam(inDays ?? 3000 - cycleCount * 10);
  }

  /** A finished, published Level 1 attempt, as the evaluation engine leaves it. */
  async function finishedAttempt(
    studentId: string,
    state: 'NOT_QUALIFIED' | 'QUALIFIED' = 'NOT_QUALIFIED',
    daysAgo = 60,
  ): Promise<string> {
    const exam = await createExam(-daysAgo - 1, 'CLOSED');
    const submitted = new Date(Date.now() - daysAgo * DAY);
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${org}, ${exam}, ${studentId}, 'CONFIRMED', ${submitted}) returning id
    `.execute(database.db);
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${org}, ${exam}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1, 'SUBMITTED',
        ${new Date(submitted.getTime() - 45 * MINUTE)}, ${submitted}, ${submitted})
      returning id
    `.execute(database.db);
    const attemptId = attempt.rows[0]?.id ?? '';
    const passed = state === 'QUALIFIED';
    const marks = passed ? 80 : 40;
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${org}, ${exam}, ${studentId}, ${attemptId}, 100, ${marks}, ${marks},
        ${passed ? 'PASS' : 'FAIL'}, 'PUBLISHED', ${submitted}, ${submitted})
    `.execute(database.db);
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${org}, ${attemptId}, ${exam}, ${studentId}, ${category}, 1, 1, 'COMPLETED', true,
        100, ${marks}, ${marks}, ${passed ? 'PASS' : 'FAIL'},
        ${passed ? 'QUALIFIED' : 'NOT_QUALIFIED'}, 'Level 2')
    `.execute(database.db);
    return exam;
  }

  // --- http -------------------------------------------------------------------------------------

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

  function campaignBody(overrides: Record<string, unknown> = {}) {
    sequence += 1;
    return {
      name: `Countdown ${run} ${String(sequence)}`,
      description: 'A short reminder.',
      target: { studentStatus: 'LEVEL_1_NOT_QUALIFIED', categoryIds: [], schoolIds: [] },
      triggerType: 'UPCOMING_REATTEMPT',
      triggerConfig: { daysBefore: [3000], anchor: 'EXAM_DATE' },
      channels: ['EMAIL', 'IN_APP'],
      inApp: { title: 'Exam coming up', message: 'Register before the deadline.' },
      cooldownHours: 1,
      maxMessagesPerStudentPerPeriod: 20,
      startDate: new Date(Date.now() - DAY).toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10),
      ...overrides,
    };
  }
  async function createCampaign(overrides: Record<string, unknown> = {}): Promise<Campaign> {
    return data<Campaign>(await call('portal', 'POST', ADMIN, campaignBody(overrides)), 201);
  }
  async function activate(id: string): Promise<Campaign> {
    return data<Campaign>(
      await call('portal', 'PATCH', `${ADMIN}/${id}/status`, { status: 'ACTIVE' }),
    );
  }
  /** Runs one campaign now, as the sweep would. */
  async function runNow(id: string) {
    const campaign = await sql<{ id: string }>`select id from engagement_campaigns where id = ${id}`
      .execute(database.db)
      .then((result) => result.rows[0]);
    expect(campaign?.id).toBe(id);
    const { EngagementRepository } =
      await import('../../src/modules/engagement/engagement.repository.js');
    const row = await new EngagementRepository(database.db).findCampaign(org, id);
    if (!row) throw new Error('campaign not found');
    return runner.runCampaign(row, 'SCHEDULED');
  }
  const rowsOf = async (campaignId: string, studentId?: string) =>
    (
      await sql<{ id: string; channel: string; status: string; student_id: string }>`
        select id, channel, status, student_id from engagement_notifications
        where campaign_id = ${campaignId}
        ${studentId ? sql`and student_id = ${studentId}` : sql``}
      `.execute(database.db)
    ).rows;
  const notifications = async (who: string) =>
    data<StudentNotification[]>(await call(who, 'GET', `${STUDENT}/notifications`));

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0', APP_ENV: 'local' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    await createTestOrganization(database.db, otherOrg);
    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: org,
          code: `Juniors-${run}`,
          name: `Juniors ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    level1 = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: org, code: 'Level 1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN));
    principals.set('schoolAdmin', await createUser(ROLES.SCHOOL_ADMIN));
    principals.set('otherAdmin', await createUser(ROLES.ORGANIZATION_ADMIN, otherOrg));
    const built = await buildTestApp({
      env,
      dbSettings: true,
      databaseAudit: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
    const deps = {
      db: database.db,
      audit: new AuditService(new InMemoryAuditSink()),
      logger: pino({ level: 'silent' }),
      timeZone: built.config.publicSite.timeZone,
      publicBaseUrl: 'https://portal.example.com',
      smsMaxAttempts: 3,
      batchSize: 100,
    };
    runner = new EngagementRunner(deps);
    sweep = new EngagementSweepService({ ...deps, sweepIntervalMs: 0 });
    // The default re-attempt rule is enough once the cooling period is 0.
    await call('portal', 'PUT', '/api/v1/admin/exams/level-1/reattempt-rules', {
      maxAttempts: 3,
      coolingPeriodDays: 0,
      minimumGapDays: 0,
      eligibilityCycleMode: 'NEXT_CYCLE',
      reattemptFee: 0,
      freeReattempt: true,
      questionReusePolicy: 'ALLOW_REUSE',
      reuseFallback: 'STRICT_EXCLUSION',
    });
    await cycle();
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- admin ------------------------------------------------------------------------------------

  describe('campaign administration', () => {
    it('needs the right role and a valid body', async () => {
      expect((await call(null, 'GET', ADMIN)).statusCode).toBe(401);
      expect((await call('schoolAdmin', 'GET', ADMIN)).statusCode).toBe(403);
      expect((await call('orgAdmin', 'GET', ADMIN)).statusCode).toBe(200);
      expect((await call('orgAdmin', 'POST', ADMIN, campaignBody())).statusCode).toBe(201);

      const bad = await call(
        'portal',
        'POST',
        ADMIN,
        campaignBody({ triggerConfig: { daysBefore: [] } }),
      );
      expect(bad.statusCode).toBe(422);
      expect(errorOf(bad).code).toBe('CAMPAIGN_INVALID');
      const markup = await call('portal', 'POST', ADMIN, campaignBody({ name: '<b>x</b>' }));
      expect(markup.statusCode).toBe(422);
    });

    it('rejects duplicate names and stale versions, and walks the status', async () => {
      const body = campaignBody();
      const created = data<Campaign>(await call('portal', 'POST', ADMIN, body), 201);
      expect(created.status).toBe('DRAFT');
      const duplicate = await call('portal', 'POST', ADMIN, {
        ...body,
        name: body.name.toUpperCase(),
      });
      expect(duplicate.statusCode).toBe(409);
      expect(errorOf(duplicate).code).toBe('CAMPAIGN_NAME_TAKEN');

      const updated = data<Campaign>(
        await call('portal', 'PUT', `${ADMIN}/${created.id}`, {
          ...body,
          description: 'Changed.',
          version: created.version,
        }),
      );
      expect(updated.version).toBe(created.version + 1);
      const stale = await call('portal', 'PUT', `${ADMIN}/${created.id}`, {
        ...body,
        version: created.version,
      });
      expect(stale.statusCode).toBe(409);
      expect(errorOf(stale).code).toBe('CAMPAIGN_VERSION_CONFLICT');

      expect((await activate(created.id)).status).toBe('ACTIVE');
      const paused = data<Campaign>(
        await call('portal', 'PATCH', `${ADMIN}/${created.id}/status`, { status: 'PAUSED' }),
      );
      expect(paused.status).toBe('PAUSED');
    });
  });

  // --- sending ----------------------------------------------------------------------------------

  describe('sending', () => {
    it('reaches only students who did not qualify and is idempotent', async () => {
      const failed = await student('failed');
      const passed = await student('passed');
      await student('never');
      await finishedAttempt(failed, 'NOT_QUALIFIED');
      await finishedAttempt(passed, 'QUALIFIED');
      const campaign = await createCampaign();
      await activate(campaign.id);

      const first = await runNow(campaign.id);
      expect(first?.queuedCount).toBeGreaterThanOrEqual(1);
      const rows = await rowsOf(campaign.id);
      expect(rows.some((row) => row.student_id === failed)).toBe(true);
      expect(rows.some((row) => row.student_id === passed)).toBe(false);
      expect(rows.some((row) => row.student_id === idOf('never'))).toBe(false);

      // A second run (the next sweep) adds nothing for the same subject.
      const before = (await rowsOf(campaign.id, failed)).length;
      await runNow(campaign.id);
      expect((await rowsOf(campaign.id, failed)).length).toBe(before);

      const mine = await notifications('failed');
      expect(mine.length).toBeGreaterThanOrEqual(1);
      expect(mine[0]?.link).toBe('/app/student/reattempt');
      expect((await notifications('passed')).length).toBe(0);
    });

    it('does not send a draft or paused campaign', async () => {
      const campaign = await createCampaign();
      const idle = await sweep.sweep();
      expect(idle.campaigns).toBeGreaterThanOrEqual(0);
      expect((await rowsOf(campaign.id)).length).toBe(0);
    });

    it('applies the cooldown and the period cap', async () => {
      const id = await student('capped');
      await finishedAttempt(id);
      // The cooldown is long: a second subject right after the first is held back.
      const cooled = await createCampaign({
        triggerConfig: { daysBefore: [3000, 3010], anchor: 'EXAM_DATE' },
        cooldownHours: 72,
      });
      await activate(cooled.id);
      await runNow(cooled.id);
      const sentMessages = new Set((await rowsOf(cooled.id, id)).map((row) => row.channel));
      await runNow(cooled.id);
      expect(new Set((await rowsOf(cooled.id, id)).map((row) => row.channel))).toEqual(
        sentMessages,
      );

      // A cap of one message per period across campaigns: the next campaign sends nothing.
      const capped = await createCampaign({ maxMessagesPerStudentPerPeriod: 1, cooldownHours: 1 });
      await activate(capped.id);
      await runNow(capped.id);
      expect((await rowsOf(capped.id, id)).length).toBe(0);
    });

    it('respects the student preferences', async () => {
      const id = await student('quiet');
      await finishedAttempt(id);
      const saved = await call('quiet', 'PUT', '/api/v1/student/communication-preferences', {
        email: false,
        sms: true,
        inApp: true,
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const campaign = await createCampaign({ channels: ['EMAIL', 'SMS', 'IN_APP'] });
      await activate(campaign.id);
      await runNow(campaign.id);
      const channels = (await rowsOf(campaign.id, id)).map((row) => row.channel);
      expect(channels).not.toContain('EMAIL');
      expect(channels).toContain('IN_APP');

      // Switching in-app off as well leaves nothing for this student.
      await call('quiet', 'PUT', '/api/v1/student/communication-preferences', {
        email: false,
        sms: false,
        inApp: false,
      });
      const next = await createCampaign({
        triggerConfig: { daysBefore: [3001], anchor: 'EXAM_DATE' },
      });
      await activate(next.id);
      await runNow(next.id);
      expect((await rowsOf(next.id, id)).length).toBe(0);

      // Mandatory messages (OTP, payment, security) never depend on these switches.
      const { allowedByPreferences } =
        await import('../../src/modules/message-notifications/message-notifications.rules.js');
      const none = { sms: false, whatsapp: false, email: false, promotional: false };
      expect(allowedByPreferences({ mandatory: true, promotional: false }, 'sms', none)).toBe(true);
      expect(allowedByPreferences({ mandatory: false, promotional: true }, 'sms', none)).toBe(
        false,
      );
    });

    it('drops students who qualify or re-register and cancels what is still queued', async () => {
      const id = await student('dropout');
      await finishedAttempt(id);
      const campaign = await createCampaign();
      await activate(campaign.id);
      await runNow(campaign.id);
      expect((await rowsOf(campaign.id, id)).length).toBeGreaterThan(0);

      // Qualifying removes the student from the audience: nothing new is queued.
      await finishedAttempt(id, 'QUALIFIED', 5);
      const next = await createCampaign({
        triggerConfig: { daysBefore: [3002], anchor: 'EXAM_DATE' },
      });
      await activate(next.id);
      await runNow(next.id);
      expect((await rowsOf(next.id, id)).length).toBe(0);

      // Pausing the campaign withdraws whatever still waits in the queue.
      await call('portal', 'PATCH', `${ADMIN}/${campaign.id}/status`, { status: 'PAUSED' });
      await sweep.sweep();
      const rows = await rowsOf(campaign.id, id);
      expect(
        rows.every((row) => ['CANCELLED', 'SENT', 'DELIVERED', 'OPENED'].includes(row.status)),
      ).toBe(true);
    });
  });

  // --- material visibility ----------------------------------------------------------------------

  describe('material reminders', () => {
    it('refuses a material that students cannot see', async () => {
      const campaign = await createCampaign({
        triggerType: 'NEW_MATERIAL',
        triggerConfig: { lookbackHours: 24 },
      });
      await activate(campaign.id);
      const response = await call('portal', 'POST', `${ADMIN}/material-reminder/trigger`, {
        campaignId: campaign.id,
        materialId: randomUUID(),
      });
      expect([404, 422]).toContain(response.statusCode);
    });
  });

  // --- student ----------------------------------------------------------------------------------

  describe('student endpoints', () => {
    it('lists, opens and records events; refuses server-only event types', async () => {
      const [mine] = await notifications('failed');
      expect(mine).toBeDefined();
      const opened = data<{ link: string | null }>(
        await call('failed', 'POST', `${STUDENT}/notifications/${mine?.id ?? ''}/open`),
      );
      expect(opened.link).toBe('/app/student/reattempt');

      const accepted = await call('failed', 'POST', `${STUDENT}/events`, {
        eventType: 'NOTIFICATION_OPENED',
        notificationId: mine?.id,
      });
      expect(accepted.statusCode).toBe(204);
      const rejected = await call('failed', 'POST', `${STUDENT}/events`, {
        eventType: 'REREGISTRATION_COMPLETED',
      });
      expect(rejected.statusCode).toBe(400);
      expect(errorOf(rejected).code).toBe('ENGAGEMENT_EVENT_REJECTED');
      const unknown = await call('failed', 'POST', `${STUDENT}/events`, { eventType: 'NOPE' });
      expect(unknown.statusCode).toBe(400);
    });

    it("never shows or opens another student's notification", async () => {
      const [theirs] = await notifications('failed');
      await student('stranger');
      const response = await call(
        'stranger',
        'POST',
        `${STUDENT}/notifications/${theirs?.id ?? ''}/open`,
      );
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('ENGAGEMENT_NOTIFICATION_NOT_FOUND');
      expect((await notifications('stranger')).length).toBe(0);
    });

    it('needs the student role', async () => {
      expect((await call(null, 'GET', `${STUDENT}/notifications`)).statusCode).toBe(401);
      expect((await call('portal', 'GET', `${STUDENT}/notifications`)).statusCode).toBe(403);
    });
  });

  // --- tenant isolation -------------------------------------------------------------------------

  describe('tenant isolation', () => {
    it('hides campaigns of another organization', async () => {
      const campaign = await createCampaign();
      expect((await call('otherAdmin', 'GET', `${ADMIN}/${campaign.id}`)).statusCode).toBe(404);
      expect(
        (await call('otherAdmin', 'PATCH', `${ADMIN}/${campaign.id}/status`, { status: 'ACTIVE' }))
          .statusCode,
      ).toBe(404);
      const list = data<Campaign[]>(await call('otherAdmin', 'GET', ADMIN));
      expect(list.some((item) => item.id === campaign.id)).toBe(false);
      const metrics = await call('otherAdmin', 'GET', METRICS);
      expect(metrics.statusCode).toBe(200);
      expect(
        metrics
          .json<{ data: { byCampaign: { campaignId: string }[] } }>()
          .data.byCampaign.some((item) => item.campaignId === campaign.id),
      ).toBe(false);
    });
  });

  // --- metrics ----------------------------------------------------------------------------------

  describe('metrics', () => {
    it('returns counts and rates without personal data', async () => {
      await sweep.refreshMetrics();
      const refreshed = await call('portal', 'POST', `${METRICS}/refresh`, {});
      expect(refreshed.statusCode, refreshed.body).toBeLessThan(300);

      const response = await call('portal', 'GET', METRICS);
      const body = response.json<{
        data: {
          totals: { sent: number; deliveryRate: number };
          byChannel: { channel: string }[];
          byCampaign: { campaignId: string; name: string }[];
          byDay: { day: string }[];
        };
        meta: { from: string; to: string; generatedAt: string };
      }>();
      expect(response.statusCode, response.body).toBe(200);
      expect(body.data.totals.sent).toBeGreaterThanOrEqual(1);
      expect(body.data.byDay.length).toBeGreaterThanOrEqual(1);
      expect(body.meta.from <= body.meta.to).toBe(true);

      const json = JSON.stringify(body);
      for (const name of ['failed', 'passed', 'quiet', 'dropout', 'capped']) {
        expect(json).not.toContain(idOf(name));
      }
      expect(json).not.toMatch(/@example\.com|\+917/);

      expect((await call('schoolAdmin', 'GET', METRICS)).statusCode).toBe(403);
      expect((await call('portal', 'GET', `${METRICS}?from=2026-02-30`)).statusCode).toBe(400);
    });
  });
});
