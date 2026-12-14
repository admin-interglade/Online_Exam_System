import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import type {
  FaceAnalysisProvider,
  FaceAnalysisResult,
  FaceMatchProvider,
  FaceMatchResult,
} from '../../src/integrations/index.js';
import { InMemoryObjectStorage } from '../../src/integrations/storage/object-storage.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { purgeExpiredMonitoringEvidence } from '../../src/modules/exam-monitoring/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * The proctoring event log (docs/proctoring-events-api.md) against PostgreSQL: batch ingestion
 * with retries and offline replay, the recorded context and origin, the append-only guard and
 * retention, and the reviewer timeline. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const STUDENT = '/api/v1/student/exam-attempts';
const REVIEW = '/api/v1/proctor/exam-attempts';

interface BatchResult {
  results: { eventId: string; status: string; reason: string | null; severity: string | null }[];
  attemptStatus: string;
  late: boolean;
  violationCount: number;
}
interface Timeline {
  total: number;
  nextCursor: string | null;
  items: {
    id: string;
    clientEventId: string | null;
    type: string;
    severity: string;
    violation: boolean;
    source: string;
    clientOccurredAt: string | null;
    questionId: string | null;
    sectionPosition: number | null;
    snapshot: { id: string } | null;
    origin: { ip: string | null; userAgent: string | null; correlationId: string | null };
    device: Record<string, unknown>;
  }[];
}

function jpeg(seed: number): string {
  const bytes = Buffer.alloc(256, seed);
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  return bytes.toString('base64');
}

const oneFace: FaceAnalysisProvider = {
  name: 'one-face',
  analyze: (): Promise<FaceAnalysisResult> =>
    Promise.resolve({ faces: [{ confidence: 0.97, turnedAway: false }] }),
};
const matching: FaceMatchProvider = {
  name: 'matching',
  compare: (): Promise<FaceMatchResult> => Promise.resolve({ outcome: 'COMPARED', score: 0.95 }),
};

describe.skipIf(!url)('proctoring event log (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const storage = new InMemoryObjectStorage();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string }[];
  let sequence = 0;
  let category: string;
  let level: string;

  async function createUser(role: Role, organizationId = orgA): Promise<string> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `log.${run}.${n}@example.com`,
        mobile: `+916${run}${n}`,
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
          full_name: `Monitored Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: category,
          category_status: 'ASSIGNED',
          category_review_reason: null,
        })
        .execute();
    }
    const who = `${role.toLowerCase()}-${n}`;
    principals.set(who, {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return who;
  }

  /** A running attempt of a fresh student; the policy is stored on the attempt when given. */
  async function attempt(options: { proctoring?: boolean; policy?: unknown } = {}) {
    const who = await createUser(ROLES.STUDENT);
    const studentId = principals.get(who)?.userId ?? '';
    sequence += 1;
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: level,
        code: `LOG-${run}-${String(sequence)}`,
        title: `Monitored exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 30 * MINUTE),
        ends_at: new Date(Date.now() + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        cancelled_at: null,
        proctoring_enabled: options.proctoring ?? true,
        template_version_id: null,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${exam.id}, ${studentId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const inserted = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, proctoring_policy)
      values (${orgA}, ${exam.id}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1,
        'IN_PROGRESS', ${new Date(Date.now() - 5 * MINUTE)}, ${new Date(Date.now() + 40 * MINUTE)},
        ${options.policy === undefined ? null : JSON.stringify(options.policy)}::jsonb)
      returning id
    `.execute(database.db);
    return { who, studentId, attemptId: inserted.rows[0]?.id ?? '' };
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: {
        origin: ALLOWED_ORIGIN,
        'user-agent': 'OES-Test-Browser/1.0',
        ...(who ? { 'x-test-user': who } : {}),
      },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  let snapshotSeq = 0;
  const upload = (
    f: { who: string; attemptId: string },
    overrides: Record<string, unknown> = {},
  ) => {
    snapshotSeq += 1;
    return call(f.who, 'POST', `${STUDENT}/${f.attemptId}/snapshots`, {
      snapshotId: `snap-${run}-${String(snapshotSeq).padStart(4, '0')}`,
      capturedAt: new Date().toISOString(),
      trigger: 'PERIODIC',
      contentType: 'image/jpeg',
      data: jpeg(snapshotSeq % 200),
      ...overrides,
    });
  };
  const eventsOf = (attemptId: string) =>
    sql<{
      event_type: string;
      severity: string;
      confidence: string | null;
      snapshot_id: string | null;
    }>`
      select event_type, severity, confidence, snapshot_id from proctoring_events
      where attempt_id = ${attemptId} order by created_at, id`.execute(database.db);

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `LOG-${run}`,
          name: `Monitored ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    level = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: 'Level 1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const built = await buildTestApp({
      env,
      dbSettings: true,
      integrations: { storage, faceAnalysis: oneFace, faceMatch: matching },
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

  let eventSeq = 0;
  const nextId = () => {
    eventSeq += 1;
    return `evt-${run}-${String(eventSeq).padStart(5, '0')}`;
  };
  const batch = (f: { who: string; attemptId: string }, events: unknown[], device?: unknown) =>
    call(f.who, 'POST', `${STUDENT}/${f.attemptId}/proctor-events/batch`, {
      events,
      ...(device ? { device } : {}),
    });
  const ev = (eventType: string, extra: Record<string, unknown> = {}) => ({
    eventType,
    eventId: nextId(),
    occurredAt: new Date().toISOString(),
    ...extra,
  });

  it('stores a batch once, with the context, the request origin and the device details', async () => {
    const f = await attempt();
    const events = [
      ev('TAB_SWITCH', { sectionId: 'section-1', questionId: randomUUID() }),
      ev('KEYBOARD_SHORTCUT', { metadata: { shortcut: 'NOPE' } }),
      ev('WINDOW_BLUR'),
    ];
    const device = { platform: 'Windows', screen: '1920x1080', timeZone: 'Asia/Kolkata' };
    const first = data<BatchResult>(await batch(f, events, device));
    expect(first.results.map((result) => result.status)).toEqual(['STORED', 'REJECTED', 'STORED']);
    expect(first).toMatchObject({ attemptStatus: 'IN_PROGRESS', late: false, violationCount: 1 });

    // The browser did not hear back and sends the same batch again: nothing is stored twice.
    const retry = data<BatchResult>(await batch(f, events, device));
    expect(retry.results.map((result) => result.status)).toEqual([
      'DUPLICATE',
      'REJECTED',
      'DUPLICATE',
    ]);
    expect(retry.violationCount).toBe(1);

    const rows = await sql<{
      student_id: string;
      question_id: string | null;
      section_position: number | null;
      source: string;
      user_agent: string | null;
      client_ip: string | null;
      correlation_id: string | null;
      device: Record<string, unknown>;
      client_occurred_at: Date | null;
      created_at: Date;
    }>`
      select student_id, question_id, section_position, source, user_agent, client_ip,
             correlation_id, device, client_occurred_at, created_at
      from proctoring_events where attempt_id = ${f.attemptId} order by occurred_at, id
    `.execute(database.db);
    expect(rows.rows).toHaveLength(2);
    const [tab] = rows.rows;
    expect(tab).toMatchObject({
      student_id: f.studentId,
      // A question the attempt does not have is not recorded; the section is kept when it exists.
      question_id: null,
      source: 'CLIENT',
      user_agent: 'OES-Test-Browser/1.0',
      device,
    });
    expect(tab?.correlation_id).toBeTruthy();
    expect(tab?.client_occurred_at).not.toBeNull();
    expect((await eventsOf(f.attemptId)).rows).toHaveLength(2);
  });

  it('replays events buffered offline after the attempt ended, for review only', async () => {
    const f = await attempt({
      policy: { enabled: true, maxViolations: 1, flagAfter: 1, action: 'FORCE_SUBMIT' },
    });
    const endedAt = new Date(Date.now() - 2 * MINUTE);
    await sql`
      update exam_attempts set status = 'AUTO_SUBMITTED', submitted_at = ${endedAt}
      where id = ${f.attemptId}
    `.execute(database.db);
    const before = ev('TAB_SWITCH', {
      occurredAt: new Date(endedAt.getTime() - MINUTE).toISOString(),
    });
    const after = ev('TAB_SWITCH', { occurredAt: new Date().toISOString() });
    const replay = data<BatchResult>(await batch(f, [before, after]));
    expect(replay).toMatchObject({ late: true, attemptStatus: 'AUTO_SUBMITTED' });
    expect(replay.results.map((result) => [result.status, result.reason])).toEqual([
      ['STORED', null],
      ['DROPPED', 'AFTER_ATTEMPT_END'],
    ]);
    // The single-event endpoint keeps its contract: refused once the attempt has ended.
    expect(
      (await call(f.who, 'POST', `${STUDENT}/${f.attemptId}/proctor-events`, ev('TAB_SWITCH')))
        .statusCode,
    ).toBe(409);
  });

  it('applies the policy once per batch (FORCE_SUBMIT ends the exam)', async () => {
    const f = await attempt({
      policy: { enabled: true, maxViolations: 2, flagAfter: 1, action: 'FORCE_SUBMIT' },
    });
    const result = data<BatchResult>(
      await batch(f, [ev('TAB_SWITCH'), ev('RIGHT_CLICK'), ev('WINDOW_BLUR')]),
    );
    expect(result).toMatchObject({ attemptStatus: 'FORCED_SUBMITTED', violationCount: 2 });
    expect(
      auditEvents.some((event) => event.action === 'exam-attempts.submit.proctor-forced'),
    ).toBe(true);
  });

  it('keeps the log append-only; only the retention job deletes', async () => {
    const f = await attempt();
    data<BatchResult>(await batch(f, [ev('WINDOW_BLUR')]));
    await expect(
      sql`update proctoring_events set severity = 'INFO' where attempt_id = ${f.attemptId}`.execute(
        database.db,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      sql`delete from proctoring_events where attempt_id = ${f.attemptId}`.execute(database.db),
    ).rejects.toThrow(/append-only/);

    await sql`
      insert into proctoring_events
        (organization_id, attempt_id, student_id, event_type, severity, occurred_at,
         retention_until)
      values (${orgA}, ${f.attemptId}, ${f.studentId}, 'WINDOW_BLUR', 'INFO', now(),
              ${new Date(Date.now() - MINUTE)})
    `.execute(database.db);
    const purge = await purgeExpiredMonitoringEvidence({ db: database.db, storage }, new Date());
    expect(purge.deletedEvents).toBeGreaterThanOrEqual(1);
    expect((await eventsOf(f.attemptId)).rows).toHaveLength(1);
  });

  it('gives reviewers a filtered, paged timeline with the linked snapshot, and audits it', async () => {
    const f = await attempt();
    const snapshotId = `snap-${run}-link`;
    const linked = ev('TAB_SWITCH', { snapshotRef: snapshotId });
    data<BatchResult>(
      await batch(f, [
        linked,
        ev('WINDOW_BLUR'),
        ev('RIGHT_CLICK'),
        ev('WINDOW_RESIZE', {
          metadata: { width: 800, height: 600, screenWidth: 1920, screenHeight: 1080 },
        }),
      ]),
    );
    // The snapshot arrives after the event: the timeline still links them.
    data(await upload(f, { snapshotId, trigger: 'VIOLATION', triggerEvent: 'TAB_SWITCH' }), 201);

    const admin = await createUser(ROLES.ORGANIZATION_ADMIN);
    const all = data<Timeline>(await call(admin, 'GET', `${REVIEW}/${f.attemptId}/events?limit=2`));
    expect(all.total).toBe(4);
    expect(all.items).toHaveLength(2);
    expect(all.items[0]).toMatchObject({
      clientEventId: linked.eventId,
      type: 'TAB_SWITCH',
      violation: true,
      source: 'CLIENT',
      origin: { userAgent: 'OES-Test-Browser/1.0' },
    });
    expect(all.items[0]?.snapshot).not.toBeNull();
    expect(all.nextCursor).not.toBeNull();
    const rest = data<Timeline>(
      await call(
        admin,
        'GET',
        `${REVIEW}/${f.attemptId}/events?limit=2&cursor=${all.nextCursor ?? ''}`,
      ),
    );
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();
    expect(new Set([...all.items, ...rest.items].map((item) => item.id)).size).toBe(4);

    const violations = data<Timeline>(
      await call(admin, 'GET', `${REVIEW}/${f.attemptId}/events?violationsOnly=true`),
    );
    expect(violations.items.map((item) => item.type).sort()).toEqual(['RIGHT_CLICK', 'TAB_SWITCH']);
    const typed = data<Timeline>(
      await call(admin, 'GET', `${REVIEW}/${f.attemptId}/events?types=WINDOW_RESIZE,WINDOW_BLUR`),
    );
    expect(typed.total).toBe(2);
    expect(auditEvents.some((event) => event.action === 'proctoring.timeline.viewed')).toBe(true);

    const first = all.items[0];
    const detail = data<{ event: { id: string }; snapshot: { id: string } | null }>(
      await call(admin, 'GET', `${REVIEW}/${f.attemptId}/events/${first?.id ?? ''}`),
    );
    expect(detail.event.id).toBe(first?.id);
    expect(detail.snapshot?.id).toBe(first?.snapshot?.id);

    // Another organization's admin sees nothing; a student cannot read the log.
    const outsider = await createUser(ROLES.ORGANIZATION_ADMIN, orgB);
    expect((await call(outsider, 'GET', `${REVIEW}/${f.attemptId}/events`)).statusCode).toBe(404);
    expect((await call(f.who, 'GET', `${REVIEW}/${f.attemptId}/events`)).statusCode).toBe(403);
    expect(
      (await call(admin, 'GET', `${REVIEW}/${f.attemptId}/events?cursor=bm90LWEtY3Vyc29y`))
        .statusCode,
    ).toBe(400);
  });
});
