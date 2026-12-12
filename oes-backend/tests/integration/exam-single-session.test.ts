import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ScryptPasswordHasher } from '../../src/common/security/password.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * One active exam session per student (docs/exam-single-session-api.md) against PostgreSQL, with
 * real sign-ins: a second sign-in or exam window during a running exam is blocked or ends the
 * first, and every case is stored as a proctoring incident with the device fingerprint and ip.
 * Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const SESSION = 'oes_session';
const PASSWORD = 'correct horse battery staple';
const MINUTE = 60_000;
const hasher = new ScryptPasswordHasher({ logN: 10 });
const FP_A = 'a1'.repeat(32);
const FP_B = 'b2'.repeat(32);

type Policy = 'BLOCK_NEW' | 'TERMINATE_PREVIOUS' | null;

interface Fixture {
  studentId: string;
  email: string;
  attemptId: string;
}
interface IncidentRow {
  event_type: string;
  severity: string;
  ip: string | null;
  user_agent: string | null;
  device_fingerprint: string | null;
  details: Record<string, unknown>;
}

describe.skipIf(!url)('single active exam session (PostgreSQL)', () => {
  const organizationId = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; metadata?: Record<string, unknown> }[];
  let category: string;
  let level: string;
  let sequence = 0;

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      AUTH_REGISTRATION_ORGANIZATION_ID: organizationId,
      AUTH_LOGIN_RATE_LIMIT_MAX: '1000',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, organizationId);
    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: organizationId,
          code: `SS-${run}`,
          name: `Single session ${run}`,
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
        .values({ organization_id: organizationId, code: 'Level 1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const built = await buildTestApp({ env, dbSessions: true, dbSettings: true });
    app = built.app;
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- fixtures ---------------------------------------------------------------------------------

  /** A student with a profile; a running attempt only when a policy (or null = unset) is given. */
  async function student(options: { attempt: false | { policy: Policy } }): Promise<Fixture> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const email = `ss.${run}.${n}@example.com`;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email,
        mobile: `+917${run}${n}`,
        username: `ss${run}${n}`,
        display_name: `Single ${n}`,
        password_hash: await hasher.hash(PASSWORD),
        status: 'ACTIVE',
        email_verified: true,
        mobile_verified: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: 'STUDENT' })
      .execute();
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: user.id,
        organization_id: organizationId,
        school_id: null,
        school_name_other: 'Test School',
        full_name: `Single Student ${n}`,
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
    if (!options.attempt) return { studentId: user.id, email, attemptId: '' };
    return { studentId: user.id, email, attemptId: await attempt(user.id, options.attempt.policy) };
  }

  async function attempt(studentId: string, policy: Policy): Promise<string> {
    sequence += 1;
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: organizationId,
        category_id: category,
        exam_level_id: level,
        code: `SS-${run}-${String(sequence)}`,
        title: `Single session exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 30 * MINUTE),
        ends_at: new Date(Date.now() + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        cancelled_at: null,
        proctoring_enabled: false,
        template_version_id: null,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${organizationId}, ${exam.id}, ${studentId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const inserted = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, concurrent_session_policy)
      values (${organizationId}, ${exam.id}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1,
        'IN_PROGRESS', ${new Date(Date.now() - 5 * MINUTE)}, ${new Date(Date.now() + 40 * MINUTE)},
        ${policy})
      returning id
    `.execute(database.db);
    return inserted.rows[0]?.id ?? '';
  }

  // --- http -------------------------------------------------------------------------------------

  const login = (
    fixture: Fixture,
    options: { fingerprint?: string; cookie?: string; userAgent?: string } = {},
  ): Promise<InjectResponse> =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: {
        origin: ALLOWED_ORIGIN,
        ...(options.fingerprint ? { 'x-device-fingerprint': options.fingerprint } : {}),
        ...(options.userAgent ? { 'user-agent': options.userAgent } : {}),
      },
      ...(options.cookie ? { cookies: { [SESSION]: options.cookie } } : {}),
      payload: { identifier: fixture.email, password: PASSWORD },
    });
  const tokenOf = (response: InjectResponse) =>
    response.cookies.find((item) => item.name === SESSION)?.value ?? '';
  const me = (token: string) =>
    app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: { [SESSION]: token } });
  const resume = (
    fixture: Fixture,
    token: string,
    sessionId: string,
    fingerprint?: string,
  ): Promise<InjectResponse> =>
    app.inject({
      method: 'POST',
      url: `/api/v1/student/exam-attempts/${fixture.attemptId}/resume`,
      headers: {
        origin: ALLOWED_ORIGIN,
        'user-agent': 'Second Device Browser',
        ...(fingerprint ? { 'x-device-fingerprint': fingerprint } : {}),
      },
      cookies: { [SESSION]: token },
      payload: { sessionId },
    });
  const codeOf = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;
  const incidents = async (fixture: Fixture): Promise<IncidentRow[]> =>
    (
      await sql<IncidentRow>`
        select event_type, severity, ip, user_agent, device_fingerprint, details
        from proctoring_events
        where attempt_id = ${fixture.attemptId}
          and event_type in ('CONCURRENT_SESSION_BLOCKED', 'CONCURRENT_SESSION_TERMINATED')
        order by created_at`.execute(database.db)
    ).rows;

  // --- sign-in ----------------------------------------------------------------------------------

  it('lets a second device sign in when no exam is running', async () => {
    const who = await student({ attempt: false });
    const first = await login(who, { fingerprint: FP_A });
    const second = await login(who, { fingerprint: FP_B });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect((await me(tokenOf(first))).statusCode).toBe(200);
    expect((await me(tokenOf(second))).statusCode).toBe(200);
    const stored = await database.db
      .selectFrom('auth_sessions')
      .select('device_fingerprint')
      .where('user_id', '=', who.studentId)
      .execute();
    expect(stored.map((row) => row.device_fingerprint).sort()).toEqual([FP_A, FP_B]);
  });

  it('blocks a second device while an exam is running (default policy) and records the incident', async () => {
    const who = await student({ attempt: { policy: null } });
    const first = await login(who, { fingerprint: FP_A });
    expect(first.statusCode).toBe(200);

    const blocked = await login(who, { fingerprint: FP_B, userAgent: 'Second Device Browser' });
    expect(blocked.statusCode).toBe(409);
    expect(codeOf(blocked)).toBe('ACTIVE_EXAM_SESSION');
    expect(tokenOf(blocked)).toBe('');
    // The first device is untouched.
    expect((await me(tokenOf(first))).statusCode).toBe(200);

    const [incident, ...rest] = await incidents(who);
    expect(rest).toEqual([]);
    expect(incident).toMatchObject({
      event_type: 'CONCURRENT_SESSION_BLOCKED',
      severity: 'WARNING',
      device_fingerprint: FP_B,
      user_agent: 'Second Device Browser',
      details: { policy: 'BLOCK_NEW', source: 'SIGN_IN', otherSessions: 1, sameFingerprint: false },
    });
    expect(incident?.ip).toEqual(expect.any(String));
    const failure = await database.db
      .selectFrom('login_events')
      .select(['result', 'failure_reason'])
      .where('user_id', '=', who.studentId)
      .where('result', '=', 'FAILURE')
      .executeTakeFirstOrThrow();
    expect(failure.failure_reason).toBe('ACTIVE_EXAM_SESSION');
  });

  it('does not treat the same browser signing in again as a second device', async () => {
    const who = await student({ attempt: { policy: 'BLOCK_NEW' } });
    const first = await login(who, { fingerprint: FP_A });
    const again = await login(who, { fingerprint: FP_A, cookie: tokenOf(first) });
    expect(again.statusCode).toBe(200);
    expect(await incidents(who)).toEqual([]);
    // The old cookie was rotated away; only one live sign-in remains.
    expect((await me(tokenOf(first))).statusCode).toBe(401);
    expect((await me(tokenOf(again))).statusCode).toBe(200);
  });

  it('lets a device in after the other sign-in went quiet', async () => {
    const who = await student({ attempt: { policy: 'BLOCK_NEW' } });
    const first = await login(who, { fingerprint: FP_A });
    await sql`update auth_sessions set last_seen_at = now() - interval '10 minutes'
              where user_id = ${who.studentId}`.execute(database.db);
    const second = await login(who, { fingerprint: FP_B });
    expect(second.statusCode).toBe(200);
    expect(await incidents(who)).toEqual([]);
    expect((await me(tokenOf(first))).statusCode).toBe(200);
  });

  it('TERMINATE_PREVIOUS signs the first device out and records the incident', async () => {
    const who = await student({ attempt: { policy: 'TERMINATE_PREVIOUS' } });
    const first = await login(who, { fingerprint: FP_A });
    // The first device has the exam open.
    expect((await resume(who, tokenOf(first), 'window-aaaa-1111', FP_A)).statusCode).toBe(200);

    const second = await login(who, { fingerprint: FP_B });
    expect(second.statusCode).toBe(200);
    expect((await me(tokenOf(first))).statusCode).toBe(401);
    expect((await me(tokenOf(second))).statusCode).toBe(200);

    const revoked = await database.db
      .selectFrom('auth_sessions')
      .select(['revoked_reason', 'device_fingerprint'])
      .where('user_id', '=', who.studentId)
      .where('revoked_at', 'is not', null)
      .execute();
    expect(revoked).toEqual([
      { revoked_reason: 'EXAM_SESSION_REPLACED', device_fingerprint: FP_A },
    ]);
    const [incident] = await incidents(who);
    expect(incident).toMatchObject({
      event_type: 'CONCURRENT_SESSION_TERMINATED',
      severity: 'CRITICAL',
      device_fingerprint: FP_B,
      details: { policy: 'TERMINATE_PREVIOUS', source: 'SIGN_IN', otherSessions: 1 },
    });
    const windows = await sql<{ status: string }>`
      select status from exam_attempt_sessions where attempt_id = ${who.attemptId}`.execute(
      database.db,
    );
    expect(windows.rows).toEqual([{ status: 'REPLACED' }]);
    // The audit trail of the new sign-in says it replaced another.
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'auth.session.created' && event.metadata?.examSessionsReplaced === 1,
      ),
    ).toBe(true);
  });

  // --- exam window ------------------------------------------------------------------------------

  it('stores the fingerprint, ip and sign-in of every exam session', async () => {
    const who = await student({ attempt: { policy: 'BLOCK_NEW' } });
    const first = await login(who, { fingerprint: FP_A });
    const opened = await resume(who, tokenOf(first), 'window-aaaa-1111', FP_A);
    expect(opened.statusCode).toBe(200);
    const row = await sql<{
      device_fingerprint: string | null;
      auth_session_id: string | null;
      ip: string | null;
      user_agent: string | null;
    }>`select device_fingerprint, auth_session_id, ip, user_agent from exam_attempt_sessions
       where attempt_id = ${who.attemptId}`.execute(database.db);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]).toMatchObject({
      device_fingerprint: FP_A,
      user_agent: 'Second Device Browser',
    });
    expect(row.rows[0]?.auth_session_id).toEqual(expect.any(String));
    expect(row.rows[0]?.ip).toEqual(expect.any(String));
  });

  it('BLOCK_NEW refuses the exam from a device signed in before the exam, and records it', async () => {
    const who = await student({ attempt: false });
    const first = await login(who, { fingerprint: FP_A });
    const second = await login(who, { fingerprint: FP_B }); // no exam yet: both are allowed
    who.attemptId = await attempt(who.studentId, 'BLOCK_NEW');

    expect((await resume(who, tokenOf(first), 'window-aaaa-1111', FP_A)).statusCode).toBe(200);
    const refused = await resume(who, tokenOf(second), 'window-bbbb-2222', FP_B);
    expect(refused.statusCode).toBe(409);
    expect(codeOf(refused)).toBe('ACTIVE_EXAM_SESSION');

    const [incident] = await incidents(who);
    expect(incident).toMatchObject({
      event_type: 'CONCURRENT_SESSION_BLOCKED',
      severity: 'WARNING',
      device_fingerprint: FP_B,
      details: { policy: 'BLOCK_NEW', source: 'EXAM_RESUME' },
    });
    // The first window keeps working and is still the only exam session.
    expect((await resume(who, tokenOf(first), 'window-aaaa-1111', FP_A)).statusCode).toBe(200);
    const windows = await sql<{ session_id: string; status: string }>`
      select session_id, status from exam_attempt_sessions where attempt_id = ${who.attemptId}`.execute(
      database.db,
    );
    expect(windows.rows).toEqual([{ session_id: 'window-aaaa-1111', status: 'ACTIVE' }]);
  });

  it('TERMINATE_PREVIOUS lets the second device take the exam over and signs the first out', async () => {
    const who = await student({ attempt: false });
    const first = await login(who, { fingerprint: FP_A });
    const second = await login(who, { fingerprint: FP_B });
    who.attemptId = await attempt(who.studentId, 'TERMINATE_PREVIOUS');

    expect((await resume(who, tokenOf(first), 'window-aaaa-1111', FP_A)).statusCode).toBe(200);
    const taken = await resume(who, tokenOf(second), 'window-bbbb-2222', FP_B);
    expect(taken.statusCode).toBe(200);
    expect(taken.json<{ data: { sessionStatus: string } }>().data.sessionStatus).toBe('RESUMED');

    expect((await me(tokenOf(first))).statusCode).toBe(401);
    expect((await me(tokenOf(second))).statusCode).toBe(200);
    const [incident] = await incidents(who);
    expect(incident).toMatchObject({
      event_type: 'CONCURRENT_SESSION_TERMINATED',
      severity: 'CRITICAL',
      device_fingerprint: FP_B,
      details: { policy: 'TERMINATE_PREVIOUS', source: 'EXAM_RESUME' },
    });
    const windows = await sql<{ session_id: string; status: string }>`
      select session_id, status from exam_attempt_sessions where attempt_id = ${who.attemptId}
      order by session_id`.execute(database.db);
    expect(windows.rows).toEqual([
      { session_id: 'window-aaaa-1111', status: 'REPLACED' },
      { session_id: 'window-bbbb-2222', status: 'ACTIVE' },
    ]);
    // The replaced window can no longer use the attempt.
    const old = await app.inject({
      method: 'GET',
      url: `/api/v1/student/exam-attempts/${who.attemptId}/status`,
      headers: { 'x-exam-session-id': 'window-aaaa-1111' },
      cookies: { [SESSION]: tokenOf(second) },
    });
    expect(old.statusCode).toBe(409);
    expect(codeOf(old)).toBe('SESSION_REPLACED');
  });

  it('keeps the tab rules for a second tab of the same sign-in', async () => {
    const who = await student({ attempt: { policy: 'BLOCK_NEW' } });
    const only = await login(who, { fingerprint: FP_A });
    expect((await resume(who, tokenOf(only), 'window-aaaa-1111', FP_A)).statusCode).toBe(200);
    const tab = await resume(who, tokenOf(only), 'window-aaaa-2222', FP_A);
    expect(tab.statusCode).toBe(200); // allowNewTabResume (default) still applies
    expect(await incidents(who)).toEqual([]);
  });
});
