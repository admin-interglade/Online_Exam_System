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
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Configurable proctoring rules (docs/proctoring-rules-api.md) against PostgreSQL: threshold
 * boundaries, once-only actions under retries and concurrent batches, the integrity score, the
 * pause and the reviewer endpoints. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const STUDENT = '/api/v1/student/exam-attempts';
const REVIEW = '/api/v1/proctor/exam-attempts';

interface BatchResult {
  results: { eventId: string; status: string }[];
  attemptStatus: string;
  violationCount: number;
  actions: { action: string; message: string }[];
  paused: boolean;
}
interface Integrity {
  integrityScore: number;
  reviewStatus: string;
  paused: { since: string } | null;
  rulesSource: string;
  evaluations: { thresholdId: string; action: string; outcome: string; observedValue: number }[];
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

describe.skipIf(!url)('proctoring rules (PostgreSQL)', () => {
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
        email: `rules.${run}.${n}@example.com`,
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
  async function attempt(
    options: { proctoring?: boolean; policy?: unknown; rules?: unknown } = {},
  ) {
    const who = await createUser(ROLES.STUDENT);
    const studentId = principals.get(who)?.userId ?? '';
    sequence += 1;
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: level,
        code: `RUL-${run}-${String(sequence)}`,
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
         started_at, expires_at, proctoring_policy, violation_rules)
      values (${orgA}, ${exam.id}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1,
        'IN_PROGRESS', ${new Date(Date.now() - 5 * MINUTE)}, ${new Date(Date.now() + 40 * MINUTE)},
        ${options.policy === undefined ? null : JSON.stringify(options.policy)}::jsonb,
        ${options.rules === undefined ? null : JSON.stringify(options.rules)}::jsonb)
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
          code: `RUL-${run}`,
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
    return `rul-${run}-${String(eventSeq).padStart(5, '0')}`;
  };
  const batch = (f: { who: string; attemptId: string }, events: unknown[]) =>
    call(f.who, 'POST', `${STUDENT}/${f.attemptId}/proctor-events/batch`, { events });
  const ev = (eventType: string) => ({
    eventType,
    eventId: nextId(),
    occurredAt: new Date().toISOString(),
  });
  const tabs = (count: number) => Array.from({ length: count }, () => ev('TAB_SWITCH'));
  const evaluationsOf = (attemptId: string) =>
    sql<{ threshold_id: string; outcome: string }>`
      select threshold_id, outcome from proctoring_rule_evaluations
      where attempt_id = ${attemptId} order by created_at, id`.execute(database.db);

  const PRESET = {
    enabled: true,
    events: [{ eventType: 'TAB_SWITCH', weight: 10, countsAsViolation: true }],
    thresholds: [
      {
        id: 'tab-final',
        metric: 'EVENT_COUNT',
        eventType: 'TAB_SWITCH',
        value: 3,
        action: 'FINAL_WARNING',
      },
      {
        id: 'tab-submit',
        metric: 'EVENT_COUNT',
        eventType: 'TAB_SWITCH',
        value: 5,
        action: 'AUTO_SUBMIT',
      },
    ],
  };

  it('warns finally at the third tab switch and auto-submits at the fifth, once', async () => {
    const f = await attempt({ rules: PRESET });
    const two = data<BatchResult>(await batch(f, tabs(2)));
    expect(two.actions).toEqual([]);

    const third = data<BatchResult>(await batch(f, tabs(1)));
    expect(third.actions.map((a) => a.action)).toEqual(['FINAL_WARNING']);
    expect(third.attemptStatus).toBe('IN_PROGRESS');

    const fourth = data<BatchResult>(await batch(f, tabs(1)));
    expect(fourth.actions).toEqual([]);

    const fifth = data<BatchResult>(await batch(f, tabs(1)));
    expect(fifth.actions.map((a) => a.action)).toEqual(['AUTO_SUBMIT']);
    expect(fifth.attemptStatus).toBe('FORCED_SUBMITTED');

    const evaluations = await evaluationsOf(f.attemptId);
    expect(evaluations.rows.map((row) => [row.threshold_id, row.outcome])).toEqual([
      ['tab-final', 'APPLIED'],
      ['tab-submit', 'APPLIED'],
    ]);
    const submissions = await sql<{ n: string }>`
      select count(*) as n from exam_submissions where attempt_id = ${f.attemptId}`.execute(
      database.db,
    );
    expect(Number(submissions.rows[0]?.n)).toBe(1);
    const score = await sql<{ integrity_score: string; proctoring_review_status: string }>`
      select integrity_score, proctoring_review_status from exam_attempts
      where id = ${f.attemptId}`.execute(database.db);
    expect(Number(score.rows[0]?.integrity_score)).toBe(50);
    expect(score.rows[0]?.proctoring_review_status).toBe('FLAGGED');
    expect(auditEvents.some((e) => e.action === 'exam-attempts.proctoring-rule-triggered')).toBe(
      true,
    );
  });

  it('a replayed batch triggers nothing again', async () => {
    const f = await attempt({ rules: PRESET });
    const events = tabs(3);
    const first = data<BatchResult>(await batch(f, events));
    expect(first.actions.map((a) => a.action)).toEqual(['FINAL_WARNING']);
    const replay = data<BatchResult>(await batch(f, events));
    expect(replay.results.every((r) => r.status === 'DUPLICATE')).toBe(true);
    expect(replay.actions).toEqual([]);
    expect((await evaluationsOf(f.attemptId)).rows).toHaveLength(1);
  });

  it('concurrent batches crossing the same threshold act exactly once', async () => {
    const f = await attempt({ rules: PRESET });
    const responses = await Promise.all([batch(f, tabs(2)), batch(f, tabs(2))]);
    const results = responses.map((response) => data<BatchResult>(response));
    const fired = results.flatMap((result) => result.actions.map((a) => a.action));
    expect(fired).toEqual(['FINAL_WARNING']);
    expect((await evaluationsOf(f.attemptId)).rows).toHaveLength(1);
  });

  it('a simple FORCE_SUBMIT policy still submits at its maximum', async () => {
    const f = await attempt({
      policy: { enabled: true, maxViolations: 2, flagAfter: 1, action: 'FORCE_SUBMIT' },
    });
    const first = data<BatchResult>(await batch(f, tabs(1)));
    expect(first.actions.map((a) => a.action)).toEqual(['FLAG_FOR_REVIEW']);
    const second = data<BatchResult>(await batch(f, tabs(1)));
    expect(second.attemptStatus).toBe('FORCED_SUBMITTED');
  });

  it('pauses the attempt, blocks the submit, and a reviewer resumes it with the time kept', async () => {
    const f = await attempt({
      rules: {
        enabled: true,
        events: [{ eventType: 'TAB_SWITCH', weight: 20, countsAsViolation: true }],
        thresholds: [{ id: 'hold', metric: 'VIOLATION_COUNT', value: 2, action: 'PAUSE' }],
      },
    });
    const paused = data<BatchResult>(await batch(f, tabs(2)));
    expect(paused.paused).toBe(true);
    expect(paused.actions.map((a) => a.action)).toEqual(['PAUSE']);

    const submit = await call(f.who, 'POST', `${STUDENT}/${f.attemptId}/submit`, {
      submissionType: 'MANUAL',
    });
    expect(submit.statusCode).toBe(409);
    expect(submit.json<{ error: { code: string } }>().error.code).toBe('ATTEMPT_PAUSED');

    const admin = await createUser(ROLES.ORGANIZATION_ADMIN);
    const queue = await call(admin, 'GET', `${REVIEW}?status=PAUSED`);
    expect(queue.statusCode, queue.body).toBe(200);
    expect(
      queue.json<{ data: { attemptId: string }[] }>().data.map((item) => item.attemptId),
    ).toContain(f.attemptId);

    const integrity = data<Integrity>(
      await call(admin, 'GET', `${REVIEW}/${f.attemptId}/integrity`),
    );
    expect(integrity).toMatchObject({
      integrityScore: 60,
      reviewStatus: 'FLAGGED',
      rulesSource: 'TEMPLATE_RULES',
    });
    expect(integrity.paused).not.toBeNull();
    expect(integrity.evaluations.map((e) => [e.thresholdId, e.outcome])).toEqual([
      ['hold', 'APPLIED'],
    ]);

    // The student may neither read the integrity nor lift the pause.
    expect((await call(f.who, 'GET', `${REVIEW}/${f.attemptId}/integrity`)).statusCode).toBe(403);
    expect(
      (await call(f.who, 'POST', `${REVIEW}/${f.attemptId}/resume-paused`, { reason: 'ok now' }))
        .statusCode,
    ).toBe(403);

    const before = await sql<{ expires_at: Date }>`
      select expires_at from exam_attempts where id = ${f.attemptId}`.execute(database.db);
    const resumed = await call(admin, 'POST', `${REVIEW}/${f.attemptId}/resume-paused`, {
      reason: 'Checked the recording: a notification popped up.',
    });
    expect(resumed.statusCode, resumed.body).toBe(200);
    const after = await sql<{ expires_at: Date; paused_at: Date | null }>`
      select expires_at, paused_at from exam_attempts where id = ${f.attemptId}`.execute(
      database.db,
    );
    expect(after.rows[0]?.paused_at).toBeNull();
    expect(after.rows[0]?.expires_at.getTime()).toBeGreaterThanOrEqual(
      before.rows[0]?.expires_at.getTime() ?? 0,
    );
    const again = await call(admin, 'POST', `${REVIEW}/${f.attemptId}/resume-paused`, {
      reason: 'twice',
    });
    expect(again.statusCode).toBe(409);
  });
});
