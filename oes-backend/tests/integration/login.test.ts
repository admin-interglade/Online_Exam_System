import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Role } from '../../src/common/constants/roles.js';
import { ScryptPasswordHasher } from '../../src/common/security/password.js';
import { requireTenant } from '../../src/common/security/tenant.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { authenticate, requireAccess } from '../../src/middleware/auth.js';
import { permissionsForRole, requireVerifiedContacts } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Login, current user, logout, sessions, lockout and RBAC (OES-35) against a real PostgreSQL
 * database. Set TEST_DATABASE_URL to enable. Each test creates its own users.
 */
const url = process.env.TEST_DATABASE_URL;
const SESSION = 'oes_session';
const PASSWORD = 'correct horse battery staple';
const hasher = new ScryptPasswordHasher({ logN: 10 });

interface SessionBody {
  data: {
    user: { id: string; roles: string[]; permissions: string[]; schoolId: string | null };
    dashboard: string;
    session: { rememberMe: boolean; expiresAt: string };
  };
}

describe.skipIf(!url)('login and sessions (PostgreSQL)', () => {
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
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, organizationId);
    schoolId = (
      await database.db
        .insertInto('schools')
        .values({ organization_id: organizationId, name: `Login Test School ${run}` })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    ({ app } = await buildTestApp({
      env,
      dbSessions: true,
      routes: (target) => {
        target.api.get(
          '/probe/portal-admin',
          { preHandler: requireAccess({ allPermissions: ['portal-admin-dashboard:view'] }) },
          async () => ({ ok: true }),
        );
        target.api.get('/probe/tenant', async (request) => ({
          tenant: requireTenant(await authenticate(request)),
        }));
        target.api.get(
          '/probe/student-area',
          { preHandler: requireVerifiedContacts },
          async () => ({
            ok: true,
          }),
        );
      },
    }));
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  /** Creates a user directly (admins have no sign-up flow); returns its identifiers. */
  async function createUser(
    role: Role,
    overrides: {
      status?: 'ACTIVE' | 'PENDING_PAYMENT' | 'SUSPENDED' | 'DISABLED';
      verified?: boolean;
      school?: boolean;
    } = {},
  ) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const values = {
      email: `login.${run}.${n}@example.com`,
      mobile: `+917${run}${n}`,
      username: `user${run}${n}`,
    };
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: overrides.school === false ? null : schoolId,
        ...values,
        display_name: `${role} ${n}`,
        password_hash: await hasher.hash(PASSWORD),
        status: overrides.status ?? (role === 'STUDENT' ? 'PENDING_PAYMENT' : 'ACTIVE'),
        email_verified: overrides.verified ?? true,
        mobile_verified: overrides.verified ?? true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    return { id: user.id, ...values };
  }

  const login = async (
    identifier: string,
    password = PASSWORD,
    extra: Record<string, unknown> = {},
    cookie?: string,
  ): Promise<InjectResponse> =>
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ALLOWED_ORIGIN },
      ...(cookie ? { cookies: { [SESSION]: cookie } } : {}),
      payload: { identifier, password, ...extra },
    });
  const get = async (path: string, token?: string): Promise<InjectResponse> =>
    await app.inject({
      method: 'GET',
      url: path,
      ...(token ? { cookies: { [SESSION]: token } } : {}),
    });
  const sessionToken = (response: InjectResponse) =>
    response.cookies.find((item) => item.name === SESSION)?.value ?? '';
  const errorCode = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;

  it('signs in with email, mobile or username, and sets a secure session cookie', async () => {
    const user = await createUser('STUDENT');
    for (const identifier of [
      ` ${user.email.toUpperCase()} `,
      user.mobile.replace('+917', '+91 7'),
      user.username.toUpperCase(),
    ]) {
      const response = await login(identifier);
      expect(response.statusCode).toBe(200);
      const body = response.json<SessionBody>().data;
      expect(body.user.roles).toEqual(['STUDENT']);
      expect([...body.user.permissions].sort()).toEqual(permissionsForRole('STUDENT').sort());
      expect(body.dashboard).toBe('STUDENT');
      const cookie = response.cookies.find((item) => item.name === SESSION);
      expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
      expect(cookie?.maxAge).toBeUndefined(); // browser-session cookie without "Remember me"
      expect(response.body).not.toContain(PASSWORD);
    }
    const events = await database.db
      .selectFrom('login_events')
      .select(['identifier_type', 'result', 'role'])
      .where('user_id', '=', user.id)
      .orderBy('created_at')
      .execute();
    expect(events).toEqual([
      { identifier_type: 'email', result: 'SUCCESS', role: 'STUDENT' },
      { identifier_type: 'mobile', result: 'SUCCESS', role: 'STUDENT' },
      { identifier_type: 'username', result: 'SUCCESS', role: 'STUDENT' },
    ]);
  });

  it('answers a wrong password and an unknown account identically', async () => {
    const user = await createUser('STUDENT');
    const wrong = await login(user.email, 'not the password at all');
    const unknown = await login(`nobody.${run}@example.com`);
    for (const response of [wrong, unknown]) {
      expect(response.statusCode).toBe(401);
      expect(errorCode(response)).toBe('INVALID_CREDENTIALS');
    }
    const strip = (r: InjectResponse) => {
      const { error } = r.json<{ error: { correlationId: string; requestId?: string } }>();
      return { ...error, correlationId: undefined, requestId: undefined };
    };
    expect(strip(wrong)).toEqual(strip(unknown));
  });

  it('never accepts a client-supplied role', async () => {
    const user = await createUser('STUDENT');
    const response = await login(user.email, PASSWORD, { role: 'PORTAL_ADMIN' });
    expect(response.statusCode).toBe(400);
  });

  it('returns each admin role with exactly its matrix permissions and dashboard', async () => {
    for (const role of ['PORTAL_ADMIN', 'SCHOOL_ADMIN', 'ORGANIZATION_ADMIN'] as const) {
      const admin = await createUser(role);
      const response = await login(admin.username);
      expect(response.statusCode).toBe(200);
      const body = response.json<SessionBody>().data;
      expect(body.user.roles).toEqual([role]);
      expect(body.dashboard).toBe(role);
      expect([...body.user.permissions].sort()).toEqual(permissionsForRole(role).sort());
    }
  });

  it('rejects suspended, disabled and not-yet-active admin accounts after a correct password only', async () => {
    const suspended = await createUser('STUDENT', { status: 'SUSPENDED' });
    expect(errorCode(await login(suspended.email))).toBe('ACCOUNT_DISABLED');
    expect(errorCode(await login(suspended.email, 'wrong password!!'))).toBe('INVALID_CREDENTIALS');
    const disabled = await createUser('PORTAL_ADMIN', { status: 'DISABLED' });
    expect(errorCode(await login(disabled.email))).toBe('ACCOUNT_DISABLED');
    const inactiveAdmin = await createUser('SCHOOL_ADMIN', { status: 'PENDING_PAYMENT' });
    expect((await login(inactiveAdmin.email)).statusCode).toBe(403);
    const noSchool = await createUser('SCHOOL_ADMIN', { school: false });
    expect(errorCode(await login(noSchool.email))).toBe('ACCOUNT_DISABLED');
  });

  it('sends an unverified student to verification without creating a session', async () => {
    const student = await createUser('STUDENT', { verified: false });
    const response = await login(student.email);
    expect(response.statusCode).toBe(403);
    expect(errorCode(response)).toBe('CONTACT_VERIFICATION_REQUIRED');
    expect(response.cookies.find((item) => item.name === SESSION)).toBeUndefined();
    const flow = response.cookies.find((item) => item.name === 'oes_registration');
    expect(flow).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
    const status = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/verification-status',
      cookies: { oes_registration: flow?.value ?? '' },
    });
    expect(status.statusCode).toBe(200);
  });

  it('locks after the configured failures, rejects during the lock, and unlocks after it', async () => {
    const user = await createUser('STUDENT');
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(errorCode(await login(user.email, 'wrong password!!'))).toBe('INVALID_CREDENTIALS');
    }
    const locking = await login(user.email, 'wrong password!!');
    expect(locking.statusCode).toBe(423);
    expect(errorCode(locking)).toBe('ACCOUNT_LOCKED');
    expect(Number(locking.headers['retry-after'])).toBeGreaterThan(800);
    expect(errorCode(await login(user.email))).toBe('ACCOUNT_LOCKED'); // even the right password

    await database.db
      .updateTable('users')
      .set({ locked_until: new Date(Date.now() - 1000) })
      .where('id', '=', user.id)
      .execute();
    expect((await login(user.email)).statusCode).toBe(200);
    const row = await database.db
      .selectFrom('users')
      .select(['failed_login_count', 'locked_until', 'last_login_at'])
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ failed_login_count: 0, locked_until: null });
    expect(row.last_login_at).not.toBeNull();
  });

  it('restarts the failure count after the reset window', async () => {
    const user = await createUser('STUDENT');
    for (let attempt = 1; attempt <= 4; attempt += 1) await login(user.email, 'wrong password!!');
    await database.db
      .updateTable('users')
      .set({ last_failed_login_at: new Date(Date.now() - 60 * 60_000) })
      .where('id', '=', user.id)
      .execute();
    expect(errorCode(await login(user.email, 'wrong password!!'))).toBe('INVALID_CREDENTIALS');
  });

  it('counts concurrent failures exactly, so parallel guesses cannot bypass the lock', async () => {
    const user = await createUser('STUDENT');
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => login(user.email, 'wrong password!!')),
    );
    const codes = responses.map(errorCode).sort();
    expect(codes).toEqual([
      ...Array<string>(4).fill('ACCOUNT_LOCKED'),
      ...Array<string>(4).fill('INVALID_CREDENTIALS'),
    ]);
  });

  it('gives "Remember me" persistent cookies and the extended session lifetime', async () => {
    const user = await createUser('STUDENT');
    const response = await login(user.email, PASSWORD, { rememberMe: true });
    const cookie = response.cookies.find((item) => item.name === SESSION);
    // The access token lives one access-token lifetime; the refresh token carries the 30 days.
    expect(cookie?.maxAge).toBe(15 * 60);
    const refresh = response.cookies.find((item) => item.name === 'oes_refresh');
    expect(refresh?.maxAge).toBeGreaterThan(43_200 * 60 - 60);
    const session = await database.db
      .selectFrom('auth_sessions')
      .select(['remember_me', 'expires_at', 'idle_timeout_minutes', 'token_hash'])
      .where('user_id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(session.remember_me).toBe(true);
    expect(session.idle_timeout_minutes).toBe(10_080);
    expect(session.expires_at.getTime() - Date.now()).toBeGreaterThan(29 * 24 * 3_600_000);
    expect(session.token_hash).not.toBe(cookie?.value); // only the hash is stored
  });

  it('returns the current user for a valid session and 401 otherwise', async () => {
    const admin = await createUser('SCHOOL_ADMIN');
    const token = sessionToken(await login(admin.email));
    const me = await get('/api/v1/auth/me', token);
    expect(me.statusCode).toBe(200);
    expect(me.json<SessionBody>().data.user).toMatchObject({ id: admin.id, schoolId });
    expect((await get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await get('/api/v1/auth/me', `${token}x`)).statusCode).toBe(401);
  });

  it('rejects expired and idle sessions', async () => {
    const user = await createUser('STUDENT');
    const expiredToken = sessionToken(await login(user.email));
    await database.db
      .updateTable('auth_sessions')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('user_id', '=', user.id)
      .execute();
    expect((await get('/api/v1/auth/me', expiredToken)).statusCode).toBe(401);

    const idleToken = sessionToken(await login(user.email));
    await database.db
      .updateTable('auth_sessions')
      .set({ last_seen_at: new Date(Date.now() - 31 * 60_000) })
      .where('user_id', '=', user.id)
      .where('revoked_at', 'is', null)
      .execute();
    expect((await get('/api/v1/auth/me', idleToken)).statusCode).toBe(401);
  });

  it('logs out: revokes the session, clears the cookie, and the token stops working', async () => {
    const user = await createUser('STUDENT');
    const token = sessionToken(await login(user.email));
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { origin: ALLOWED_ORIGIN },
      cookies: { [SESSION]: token },
    });
    expect(response.statusCode).toBe(204);
    expect(response.cookies.find((item) => item.name === SESSION)?.value).toBe('');
    expect((await get('/api/v1/auth/me', token)).statusCode).toBe(401);
    const session = await database.db
      .selectFrom('auth_sessions')
      .select('revoked_reason')
      .where('user_id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(session.revoked_reason).toBe('LOGOUT');
  });

  it('rotates the session on a new login from the same browser', async () => {
    const user = await createUser('STUDENT');
    const first = sessionToken(await login(user.email));
    const second = sessionToken(await login(user.email, PASSWORD, {}, first));
    expect(second).not.toBe(first);
    expect((await get('/api/v1/auth/me', first)).statusCode).toBe(401);
    expect((await get('/api/v1/auth/me', second)).statusCode).toBe(200);
  });

  it('ends the session as soon as the account is suspended', async () => {
    const user = await createUser('STUDENT');
    const token = sessionToken(await login(user.email));
    await database.db
      .updateTable('users')
      .set({ status: 'SUSPENDED' })
      .where('id', '=', user.id)
      .execute();
    expect((await get('/api/v1/auth/me', token)).statusCode).toBe(401);
  });

  it('enforces permissions and tenant scope on protected APIs', async () => {
    const student = await createUser('STUDENT');
    const portal = await createUser('PORTAL_ADMIN');
    const schoolAdmin = await createUser('SCHOOL_ADMIN');
    const studentToken = sessionToken(await login(student.email));

    expect((await get('/probe/portal-admin', studentToken)).statusCode).toBe(403);
    expect(
      (await get('/probe/portal-admin', sessionToken(await login(portal.email)))).statusCode,
    ).toBe(200);
    expect((await get('/probe/tenant', studentToken)).statusCode).toBe(403);
    const tenant = await get('/probe/tenant', sessionToken(await login(schoolAdmin.email)));
    expect(tenant.json<{ tenant: unknown }>().tenant).toEqual({ organizationId, schoolId });
    expect((await get('/probe/student-area', studentToken)).statusCode).toBe(200);
  });
});
