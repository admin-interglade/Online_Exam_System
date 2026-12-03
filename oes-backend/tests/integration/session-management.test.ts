import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Role } from '../../src/common/constants/roles.js';
import { ScryptPasswordHasher } from '../../src/common/security/password.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { requireAuth } from '../../src/middleware/auth.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Session management (ADR 0007): access and refresh tokens, refresh through GET /auth/me with
 * rotation and replay detection, logout revocation, the admin idle timeout and its tenant
 * setting, and token rotation on password change. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const ACCESS = 'oes_session';
const REFRESH = 'oes_refresh';
const PASSWORD = 'correct horse battery staple';
const NEW_PASSWORD = 'a brand new passphrase 42';
const hasher = new ScryptPasswordHasher({ logN: 10 });

interface Cookies {
  access: string;
  refresh: string;
}

interface SessionPolicyBody {
  data: {
    session: {
      idleTimeoutSeconds: number;
      idleWarningSeconds: number;
      idleTimeoutEnforced: boolean;
      examInProgress: boolean;
    };
  };
}

describe.skipIf(!url)('session management (PostgreSQL)', () => {
  const organizationId = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  let database: DatabaseHandle;
  let app: TestApp;
  let schoolId: string;
  let sequence = 0;

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      AUTH_REGISTRATION_ORGANIZATION_ID: organizationId,
      AUTH_LOGIN_RATE_LIMIT_MAX: '1000',
      AUTH_PASSWORD_RESET_RATE_LIMIT_MAX: '1000',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, organizationId);
    schoolId = (
      await database.db
        .insertInto('schools')
        .values({ organization_id: organizationId, name: `Session Test School ${run}` })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    ({ app } = await buildTestApp({
      env,
      dbSessions: true,
      dbSettings: true,
      routes: (target) => {
        target.api.get('/probe/protected', { preHandler: requireAuth }, () => ({ ok: true }));
      },
    }));
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  async function createUser(role: Role) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const email = `session.${run}.${n}@example.com`;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email,
        mobile: `+918${run}${n}`,
        username: `sess${run}${n}`,
        display_name: `${role} ${n}`,
        password_hash: await hasher.hash(PASSWORD),
        status: role === 'STUDENT' ? 'PENDING_PAYMENT' : 'ACTIVE',
        email_verified: true,
        mobile_verified: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    return { id: user.id, email };
  }

  const cookieValue = (response: InjectResponse, name: string) =>
    response.cookies.find((item) => item.name === name)?.value;

  async function signIn(email: string, rememberMe = false): Promise<Cookies> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ALLOWED_ORIGIN },
      payload: { identifier: email, password: PASSWORD, rememberMe },
    });
    expect(response.statusCode).toBe(200);
    return {
      access: cookieValue(response, ACCESS) ?? '',
      refresh: cookieValue(response, REFRESH) ?? '',
    };
  }

  const send = async (
    method: string,
    path: string,
    cookies: Partial<Cookies>,
    payload?: unknown,
  ): Promise<InjectResponse> =>
    await app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN },
      cookies: {
        ...(cookies.access ? { [ACCESS]: cookies.access } : {}),
        ...(cookies.refresh ? { [REFRESH]: cookies.refresh } : {}),
      },
      ...(payload === undefined ? {} : { payload }),
    });

  const expireAccessToken = async (userId: string) => {
    await database.db
      .updateTable('auth_sessions')
      .set({ access_expires_at: new Date(Date.now() - 1000) })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .execute();
  };

  it('issues both tokens in HttpOnly cookies, never in the body', async () => {
    const user = await createUser('STUDENT');
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ALLOWED_ORIGIN },
      payload: { identifier: user.email, password: PASSWORD },
    });
    const access = response.cookies.find((item) => item.name === ACCESS);
    const refresh = response.cookies.find((item) => item.name === REFRESH);
    expect(access).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(refresh).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/v1/auth' });
    expect(response.body).not.toContain(access?.value ?? 'missing');
    expect(response.body).not.toContain(refresh?.value ?? 'missing');
    const stored = await database.db
      .selectFrom('auth_sessions')
      .select(['token_hash', 'refresh_token_hash'])
      .where('user_id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(stored.token_hash).not.toBe(access?.value);
    expect(stored.refresh_token_hash).not.toBe(refresh?.value);
  });

  it('rejects an expired access token and renews it through /auth/me with the refresh token', async () => {
    const user = await createUser('STUDENT');
    const first = await signIn(user.email);
    await expireAccessToken(user.id);
    expect((await send('GET', '/probe/protected', first)).statusCode).toBe(401);

    const refreshed = await send('GET', '/api/v1/auth/me', first);
    expect(refreshed.statusCode).toBe(200);
    const second = {
      access: cookieValue(refreshed, ACCESS) ?? '',
      refresh: cookieValue(refreshed, REFRESH) ?? '',
    };
    expect(second.access).not.toBe(first.access);
    expect(second.refresh).not.toBe(first.refresh);
    expect((await send('GET', '/probe/protected', second)).statusCode).toBe(200);
  });

  it('answers a concurrent refresh without new cookies, and treats a later replay as theft', async () => {
    const user = await createUser('STUDENT');
    const first = await signIn(user.email);
    await expireAccessToken(user.id);
    const winner = await send('GET', '/api/v1/auth/me', { refresh: first.refresh });
    expect(winner.statusCode).toBe(200);

    // Another tab presents the same (just replaced) refresh token: tolerated, no cookies.
    const concurrent = await send('GET', '/api/v1/auth/me', { refresh: first.refresh });
    expect(concurrent.statusCode).toBe(200);
    expect(cookieValue(concurrent, REFRESH)).toBeUndefined();

    // Outside the grace window, the replaced token is a replay: the whole session ends.
    await database.db
      .updateTable('auth_sessions')
      .set({ refreshed_at: new Date(Date.now() - 5 * 60_000) })
      .where('user_id', '=', user.id)
      .execute();
    const replay = await send('GET', '/api/v1/auth/me', { refresh: first.refresh });
    expect(replay.statusCode).toBe(401);
    const winnerCookies = { access: cookieValue(winner, ACCESS) ?? '' };
    expect((await send('GET', '/probe/protected', winnerCookies)).statusCode).toBe(401);
    const row = await database.db
      .selectFrom('auth_sessions')
      .select('revoked_reason')
      .where('user_id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(row.revoked_reason).toBe('REFRESH_REUSE');
  });

  it('serializes simultaneous refreshes so exactly one rotates', async () => {
    const user = await createUser('STUDENT');
    const first = await signIn(user.email);
    await expireAccessToken(user.id);
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => send('GET', '/api/v1/auth/me', { refresh: first.refresh })),
    );
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200, 200, 200]);
    expect(responses.filter((response) => cookieValue(response, REFRESH)).length).toBe(1);
  });

  it('logs out server-side with an expired access token, and neither token works afterwards', async () => {
    const user = await createUser('SCHOOL_ADMIN');
    const tokens = await signIn(user.email);
    await expireAccessToken(user.id);
    const response = await send('POST', '/api/v1/auth/logout', tokens);
    expect(response.statusCode).toBe(204);
    expect(cookieValue(response, ACCESS)).toBe('');
    expect(cookieValue(response, REFRESH)).toBe('');
    expect((await send('GET', '/api/v1/auth/me', tokens)).statusCode).toBe(401);
    const row = await database.db
      .selectFrom('auth_sessions')
      .select('revoked_reason')
      .where('user_id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(row.revoked_reason).toBe('LOGOUT');
  });

  it('refuses a cross-site logout or refresh-cookie request', async () => {
    const user = await createUser('STUDENT');
    const tokens = await signIn(user.email);
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { origin: 'https://evil.example' },
      cookies: { [REFRESH]: tokens.refresh },
    });
    expect(response.statusCode).toBe(403);
  });

  it('applies the admin idle timeout on the server, for access and refresh alike', async () => {
    const admin = await createUser('PORTAL_ADMIN');
    const tokens = await signIn(admin.email);
    const me = await send('GET', '/api/v1/auth/me', tokens);
    expect(me.json<SessionPolicyBody>().data.session).toMatchObject({
      idleTimeoutSeconds: 15 * 60,
      idleWarningSeconds: 60,
      idleTimeoutEnforced: true,
      examInProgress: false,
    });

    await database.db
      .updateTable('auth_sessions')
      .set({ last_seen_at: new Date(Date.now() - 16 * 60_000) })
      .where('user_id', '=', admin.id)
      .execute();
    expect((await send('GET', '/probe/protected', tokens)).statusCode).toBe(401);
    expect((await send('GET', '/api/v1/auth/me', tokens)).statusCode).toBe(401);

    // The same inactivity does not end a student session (standard 30-minute timeout).
    const student = await createUser('STUDENT');
    const studentTokens = await signIn(student.email);
    await database.db
      .updateTable('auth_sessions')
      .set({ last_seen_at: new Date(Date.now() - 16 * 60_000) })
      .where('user_id', '=', student.id)
      .execute();
    const studentMe = await send('GET', '/api/v1/auth/me', studentTokens);
    expect(studentMe.statusCode).toBe(200);
    expect(studentMe.json<SessionPolicyBody>().data.session.idleTimeoutEnforced).toBe(false);
  });

  it("uses the organization's auth.session-policy setting for new admin sessions", async () => {
    await database.db
      .insertInto('system_settings')
      .values({
        scope: 'ORGANIZATION',
        organization_id: organizationId,
        school_id: null,
        key: 'auth.session-policy',
        value: JSON.stringify({ adminIdleTimeoutMinutes: 5, idleWarningSeconds: 30 }),
        description: null,
        created_by: null,
        updated_by: null,
      })
      .execute();
    try {
      const admin = await createUser('ORGANIZATION_ADMIN');
      const tokens = await signIn(admin.email, true);
      const session = (await send('GET', '/api/v1/auth/me', tokens)).json<SessionPolicyBody>().data
        .session;
      // "Remember me" never relaxes the admin idle timeout.
      expect(session).toMatchObject({ idleTimeoutSeconds: 300, idleWarningSeconds: 30 });
    } finally {
      await database.db
        .deleteFrom('system_settings')
        .where('organization_id', '=', organizationId)
        .where('key', '=', 'auth.session-policy')
        .execute();
    }
  });

  it('rotates this session on password change and ends the others', async () => {
    const user = await createUser('SCHOOL_ADMIN');
    const other = await signIn(user.email);
    const current = await signIn(user.email);
    const response = await send('PUT', '/api/v1/auth/change-password', current, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<{ data: unknown }>().data).toEqual({
      status: 'PASSWORD_CHANGED',
      otherSessionsRevoked: 1,
      nextStep: 'CONTINUE',
    });
    const rotated = { access: cookieValue(response, ACCESS) ?? '' };
    expect(rotated.access).not.toBe(current.access);
    expect((await send('GET', '/probe/protected', current)).statusCode).toBe(401);
    expect((await send('GET', '/probe/protected', rotated)).statusCode).toBe(200);
    expect((await send('GET', '/api/v1/auth/me', other)).statusCode).toBe(401);
  });
});
