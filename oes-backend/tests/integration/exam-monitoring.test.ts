import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import {
  type FaceAnalysisProvider,
  type FaceAnalysisResult,
  type FaceMatchProvider,
  type FaceMatchResult,
  ProviderError,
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
 * Webcam monitoring (docs/exam-monitoring-api.md) against PostgreSQL: snapshot upload and retry,
 * server-side analysis into detection events (one per episode), the face-match check, the
 * policy, reviewer access and retention. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const STUDENT = '/api/v1/student/exam-attempts';
const REVIEW = '/api/v1/proctor/exam-attempts';

interface SnapshotResult {
  snapshotId: string;
  recorded: boolean;
  duplicate: boolean;
  analysisStatus: string | null;
  detections: { type: string; confidence: number | null }[];
  violationCount: number;
  attemptStatus?: string;
}
interface Evidence {
  violationCount: number;
  events: {
    type: string;
    severity: string;
    confidence: number | null;
    snapshotId: string | null;
  }[];
  snapshots: {
    id: string;
    flags: string[];
    analysisStatus: string;
    imageAvailable: boolean;
    faceMatchScore: number | null;
  }[];
}

/** A tiny JPEG-signed image: the server checks the type by its magic bytes and the size. */
function jpeg(seed: number): string {
  const bytes = Buffer.alloc(256, seed);
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  return bytes.toString('base64');
}

class ScriptedAnalysis implements FaceAnalysisProvider {
  readonly name = 'scripted-analysis';
  next: FaceAnalysisResult | 'DOWN' = { faces: [{ confidence: 0.97, turnedAway: false }] };
  analyze(): Promise<FaceAnalysisResult> {
    if (this.next === 'DOWN') return Promise.reject(new ProviderError('scripted', 'timeout'));
    return Promise.resolve(this.next);
  }
}

class ScriptedMatch implements FaceMatchProvider {
  readonly name = 'scripted-match';
  next: FaceMatchResult = { outcome: 'COMPARED', score: 0.95 };
  calls = 0;
  compare(): Promise<FaceMatchResult> {
    this.calls += 1;
    return Promise.resolve(this.next);
  }
}

const ONE_FACE = { faces: [{ confidence: 0.97, turnedAway: false }] };

describe.skipIf(!url)('exam webcam monitoring (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const storage = new InMemoryObjectStorage();
  const analysis = new ScriptedAnalysis();
  const match = new ScriptedMatch();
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
        email: `mon.${run}.${n}@example.com`,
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
        code: `MON-${run}-${String(sequence)}`,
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
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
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
          code: `MON-${run}`,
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
      integrations: { storage, faceAnalysis: analysis, faceMatch: match },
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

  beforeEach(() => {
    analysis.next = ONE_FACE;
    match.next = { outcome: 'COMPARED', score: 0.95 };
    match.calls = 0;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('gives the monitoring settings and refuses snapshots when monitoring is off', async () => {
    const on = await attempt();
    expect(
      data<{ enabled: boolean; snapshotIntervalSeconds: number; audio: { mode: string } }>(
        await call(on.who, 'GET', `${STUDENT}/${on.attemptId}/monitoring`),
      ),
    ).toMatchObject({ enabled: true, snapshotIntervalSeconds: 45, audio: { mode: 'OFF' } });
    const off = await attempt({ proctoring: false });
    const refused = await upload(off);
    expect(refused.statusCode).toBe(409);
  });

  it('stores a snapshot once per id and records one event per detection episode', async () => {
    const f = await attempt();
    const body = {
      snapshotId: `retry-${run}-0001`,
      capturedAt: new Date().toISOString(),
      trigger: 'PERIODIC',
      contentType: 'image/jpeg',
      data: jpeg(7),
    };
    analysis.next = { faces: [] };
    const first = data<SnapshotResult>(
      await call(f.who, 'POST', `${STUDENT}/${f.attemptId}/snapshots`, body),
      201,
    );
    expect(first).toMatchObject({
      recorded: true,
      duplicate: false,
      analysisStatus: 'ANALYZED',
      detections: [{ type: 'NO_FACE', confidence: 1 }],
      violationCount: 1,
    });
    const retry = data<SnapshotResult>(
      await call(f.who, 'POST', `${STUDENT}/${f.attemptId}/snapshots`, body),
      200,
    );
    expect(retry).toMatchObject({ duplicate: true, violationCount: 1 });

    // Still no face: the same episode, no new event.
    data(await upload(f), 201);
    // Back, then gone again: a new episode.
    analysis.next = ONE_FACE;
    data(await upload(f), 201);
    analysis.next = { faces: [] };
    data(await upload(f), 201);
    analysis.next = {
      faces: [
        { confidence: 0.96, turnedAway: false },
        { confidence: 0.88, turnedAway: false },
      ],
    };
    data(await upload(f, { trigger: 'VIOLATION', triggerEvent: 'TAB_SWITCH' }), 201);

    const events = (await eventsOf(f.attemptId)).rows;
    expect(events.map((e) => e.event_type)).toEqual(['NO_FACE', 'NO_FACE', 'MULTIPLE_FACES']);
    expect(events.every((e) => e.snapshot_id !== null)).toBe(true);
    expect(events[2]?.confidence).toBe('0.880');
    const snapshots = await sql<{ n: string }>`
      select count(*) as n from proctoring_snapshots where attempt_id = ${f.attemptId}`.execute(
      database.db,
    );
    expect(snapshots.rows[0]?.n).toBe('5');
  });

  it('keeps the snapshot when the analysis fails, without any detection', async () => {
    const f = await attempt();
    analysis.next = 'DOWN';
    expect(data<SnapshotResult>(await upload(f), 201)).toMatchObject({
      analysisStatus: 'FAILED',
      detections: [],
      violationCount: 0,
    });
    expect((await eventsOf(f.attemptId)).rows).toHaveLength(0);
  });

  it('checks the face against the verified student once per interval', async () => {
    const f = await attempt();
    const key = `photos/${f.studentId}.jpg`;
    await storage.putObject({
      key,
      body: Buffer.from(jpeg(1), 'base64'),
      contentType: 'image/jpeg',
      checksumSha256: 'x'.repeat(64),
    });
    await sql`
      update student_profiles set photo_storage_key = ${key}, photo_content_type = 'image/jpeg'
      where user_id = ${f.studentId}`.execute(database.db);
    match.next = { outcome: 'COMPARED', score: 0.5 };
    const result = data<SnapshotResult>(await upload(f), 201);
    expect(result.detections).toEqual([{ type: 'FACE_MISMATCH', confidence: 0.5 }]);
    data(await upload(f), 201);
    expect(match.calls).toBe(1);
    const events = (await eventsOf(f.attemptId)).rows;
    expect(events).toEqual([
      expect.objectContaining({ event_type: 'FACE_MISMATCH', severity: 'CRITICAL' }),
    ]);
    // A potential mismatch is a review signal, never a counted violation.
    expect(result.violationCount).toBe(0);
  });

  it('applies a FORCE_SUBMIT policy to face detections', async () => {
    const f = await attempt({
      policy: { enabled: true, maxViolations: 1, flagAfter: 1, action: 'FORCE_SUBMIT' },
    });
    analysis.next = { faces: [] };
    expect(data<SnapshotResult>(await upload(f), 201)).toMatchObject({
      attemptStatus: 'FORCED_SUBMITTED',
      violationCount: 1,
    });
    const after = await upload(f);
    expect(after.statusCode).toBe(409);
  });

  it('validates the image and only accepts the student’s own running attempt', async () => {
    const f = await attempt();
    const other = await attempt();
    expect((await upload(f, { data: 'bm90IGFuIGltYWdl' })).statusCode).toBe(400);
    expect((await upload(f, { contentType: 'image/png' })).statusCode).toBe(400);
    expect((await upload({ who: other.who, attemptId: f.attemptId })).statusCode).toBe(404);
  });

  it('shows the evidence to reviewers of the tenant only, audited, and honours retention', async () => {
    const f = await attempt();
    analysis.next = { faces: [] };
    data(await upload(f), 201);
    const reviewer = await createUser(ROLES.PORTAL_ADMIN);
    const outsider = await createUser(ROLES.ORGANIZATION_ADMIN, orgB);

    const evidence = data<Evidence>(
      await call(reviewer, 'GET', `${REVIEW}/${f.attemptId}/evidence`),
    );
    expect(evidence.violationCount).toBe(1);
    expect(evidence.events[0]).toMatchObject({ type: 'NO_FACE', confidence: 1 });
    const snapshot = evidence.snapshots[0];
    expect(snapshot).toMatchObject({
      flags: ['NO_FACE'],
      analysisStatus: 'ANALYZED',
      imageAvailable: true,
    });
    expect(evidence.events[0]?.snapshotId).toBe(snapshot?.id);
    expect(auditEvents.some((e) => e.action === 'proctoring.evidence.viewed')).toBe(true);

    const image = await call(
      reviewer,
      'GET',
      `${REVIEW}/${f.attemptId}/snapshots/${snapshot?.id ?? ''}/image`,
    );
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toContain('image/jpeg');
    expect(auditEvents.some((e) => e.action === 'proctoring.snapshot.viewed')).toBe(true);

    expect((await call(outsider, 'GET', `${REVIEW}/${f.attemptId}/evidence`)).statusCode).toBe(404);
    expect((await call(f.who, 'GET', `${REVIEW}/${f.attemptId}/evidence`)).statusCode).toBe(403);

    await sql`update proctoring_snapshots set retention_until = now() - interval '1 day'
      where attempt_id = ${f.attemptId}`.execute(database.db);
    const purged = await purgeExpiredMonitoringEvidence({ db: database.db, storage }, new Date());
    expect(purged.purgedImages).toBeGreaterThanOrEqual(1);
    const after = data<Evidence>(await call(reviewer, 'GET', `${REVIEW}/${f.attemptId}/evidence`));
    expect(after.snapshots[0]?.imageAvailable).toBe(false);
    expect(
      (
        await call(
          reviewer,
          'GET',
          `${REVIEW}/${f.attemptId}/snapshots/${snapshot?.id ?? ''}/image`,
        )
      ).statusCode,
    ).toBe(404);
  });
});
