import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import { DbSessionResolver, permissionsForRole } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * School Admin management (ADR 0009) against a real PostgreSQL database. Set TEST_DATABASE_URL
 * to enable. Portal Admins are injected; School Admins sign in for real.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/school-admins';

interface Envelope<T> {
  data: T;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}
interface Account {
  id: string;
  name: string | null;
  email: string;
  school: { id: string; name: string; status: string } | null;
  status: 'ACTIVE' | 'DEACTIVATED';
  access: string;
  allowedActions: string[];
  invitation: { status: string } | null;
}
interface AccountPage {
  items: Account[];
  page: { totalItems: number };
}

describe.skipIf(!url)('School Admin management API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let cookieName: string;
  let sequence = 0;
  const schools: Record<string, string> = {};

  async function createUser(role: Role, organizationId: string): Promise<Principal> {
    sequence += 1;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `sam.${run}.${String(sequence)}@example.com`,
        mobile: `+916${run}${String(sequence).padStart(4, '0')}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  async function createSchool(organizationId: string, name: string, active = true) {
    const row = await database.db
      .insertInto('schools')
      .values({ organization_id: organizationId, name: `${name} ${run}`, is_active: active })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const outbox = () => {
    const { email } = app.deps.integrations;
    if (!(email instanceof MockEmailProvider)) throw new Error('expected the mock email adapter');
    return email.outbox;
  };
  const tokenIn = (text: string | undefined) =>
    /[?&]token=([A-Za-z0-9_-]{43})/.exec(text ?? '')?.[1] ?? '';

  let counter = 0;
  const newAdmin = (schoolId: string, overrides: Record<string, unknown> = {}) => {
    counter += 1;
    return {
      name: `Admin ${String(counter)}`,
      email: `adm.${run}.${String(counter)}@school.example`,
      mobile: `+91 95${run}${String(counter).padStart(3, '0')}`,
      schoolId,
      ...overrides,
    };
  };
  const accept = (token: string, password: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/invitations/accept',
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token, newPassword: password, confirmPassword: password },
    });
  const login = (identifier: string, password: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ALLOWED_ORIGIN },
      payload: { identifier, password },
    });

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      AUDIT_SINK: 'database',
      AUTH_PASSWORD_RESET_COOLDOWN_SECONDS: '60',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    schools.a1 = await createSchool(orgA, 'Admin School A1');
    schools.a2 = await createSchool(orgA, 'Admin School A2');
    schools.closed = await createSchool(orgA, 'Admin School Closed', false);
    schools.b1 = await createSchool(orgB, 'Admin School B1');
    principals.set('portalA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('portalB', await createUser(ROLES.PORTAL_ADMIN, orgB));
    principals.set('student', await createUser(ROLES.STUDENT, orgA));

    const config = testConfig(env);
    const real = new DbSessionResolver({ db: database.db, config });
    const built = await buildTestApp({
      env,
      databaseAudit: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          if (typeof who === 'string') return Promise.resolve(principals.get(who) ?? null);
          return real.resolve(request);
        },
      },
    });
    app = built.app;
    cookieName = built.config.security.session.cookieName;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('is for Portal Admins only, and a school of another organization is refused', async () => {
    expect((await call(null, 'GET', '/')).statusCode).toBe(401);
    expect((await call('student', 'GET', '/')).statusCode).toBe(403);
    const foreign = await call('portalA', 'POST', '/', newAdmin(schools.b1 ?? ''));
    expect(foreign.statusCode).toBe(403);
    const closed = await call('portalA', 'POST', '/', newAdmin(schools.closed ?? ''));
    expect(errorOf(closed).code).toBe('SCHOOL_INACTIVE');
  });

  it('allows several School Admins per school and lists, searches and filters them', async () => {
    const first = data<{ account: Account }>(
      await call('portalA', 'POST', '/', newAdmin(schools.a1 ?? '', { name: `Ravi ${run}` })),
      201,
    ).account;
    const second = data<{ account: Account }>(
      await call('portalA', 'POST', '/', newAdmin(schools.a1 ?? '', { name: `Meera ${run}` })),
      201,
    ).account;
    data(await call('portalA', 'POST', '/', newAdmin(schools.a2 ?? '')), 201);
    expect(first.school?.id).toBe(schools.a1);
    expect(second.school?.id).toBe(schools.a1);
    expect(first).toMatchObject({ status: 'ACTIVE', access: 'INVITATION_PENDING' });
    expect(first.allowedActions).toEqual(['EDIT', 'DEACTIVATE']);

    const atA1 = data<AccountPage>(await call('portalA', 'GET', `/?schoolId=${schools.a1 ?? ''}`));
    expect(atA1.page.totalItems).toBe(2);
    const byName = data<AccountPage>(
      await call('portalA', 'GET', `/?q=${encodeURIComponent(`meera ${run}`)}&status=ACTIVE`),
    );
    expect(byName.items.map((item) => item.id)).toEqual([second.id]);
    // Another organization sees none of them.
    expect((await call('portalB', 'GET', `/${first.id}`)).statusCode).toBe(404);
    expect(data<AccountPage>(await call('portalB', 'GET', '/')).page.totalItems).toBe(0);
  });

  it('edits permitted fields, refuses clashes, and voids the old invitation link on a new email', async () => {
    const created = data<{ account: Account }>(
      await call('portalA', 'POST', '/', newAdmin(schools.a1 ?? '')),
      201,
    ).account;
    const oldToken = tokenIn(outbox().at(-1)?.text);
    const other = data<{ account: Account }>(
      await call('portalA', 'POST', '/', newAdmin(schools.a2 ?? '')),
      201,
    ).account;

    const clash = await call('portalA', 'PATCH', `/${created.id}`, { email: other.email });
    expect(clash.statusCode).toBe(409);
    expect(errorOf(clash)).toMatchObject({
      code: 'ACCOUNT_ALREADY_EXISTS',
      details: [{ field: 'body.email' }],
    });
    expect(
      (await call('portalA', 'PATCH', `/${created.id}`, { status: 'ACTIVE' })).statusCode,
    ).toBe(400);
    expect(
      (await call('portalA', 'PATCH', `/${created.id}`, { schoolId: schools.b1 })).statusCode,
    ).toBe(403);

    const moved = data<Account>(
      await call('portalA', 'PATCH', `/${created.id}`, {
        name: 'Renamed Admin',
        email: `new.${run}@school.example`,
        schoolId: schools.a2,
      }),
    );
    expect(moved).toMatchObject({ name: 'Renamed Admin', school: { id: schools.a2 } });
    expect(moved.invitation?.status).toBe('PENDING');
    const password = 'Copper-Harbour-Lantern-7';
    expect(errorOf(await accept(oldToken, password)).code).toBe('INVITATION_INVALID');

    // Re-sent to the new address, accepted, signs in.
    data(await call('portalA', 'POST', `/${created.id}/invitation`));
    expect(outbox().at(-1)?.to).toEqual([`new.${run}@school.example`]);
    expect((await accept(tokenIn(outbox().at(-1)?.text), password)).statusCode).toBe(200);
    expect((await login(`new.${run}@school.example`, password)).statusCode).toBe(200);
  });

  it('deactivates (sessions end, sign-in refused) and reactivates, with a history', async () => {
    const created = data<{ account: Account }>(
      await call('portalA', 'POST', '/', newAdmin(schools.a1 ?? '')),
      201,
    ).account;
    const password = 'Silver-Meadow-Compass-3';
    await accept(tokenIn(outbox().at(-1)?.text), password);
    const signedIn = await login(created.email, password);
    const cookie = signedIn.cookies.find((item) => item.name === cookieName)?.value ?? '';
    const me = () =>
      app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: { [cookieName]: cookie } });
    expect((await me()).statusCode).toBe(200);

    const off = data<{ account: Account; changed: boolean; sessionsRevoked: number }>(
      await call('portalA', 'POST', `/${created.id}/deactivate`, { reason: 'Left the school' }),
    );
    expect(off).toMatchObject({
      changed: true,
      sessionsRevoked: 1,
      account: { status: 'DEACTIVATED', access: 'ACCOUNT_DEACTIVATED' },
    });
    expect(off.account.allowedActions).toEqual(['EDIT', 'REACTIVATE']);
    expect((await me()).statusCode).toBe(401);
    expect((await login(created.email, password)).statusCode).toBe(403);
    expect(errorOf(await call('portalA', 'POST', `/${created.id}/password-reset`)).code).toBe(
      'CONFLICT',
    );
    const deactivated = data<AccountPage>(await call('portalA', 'GET', '/?status=DEACTIVATED'));
    expect(deactivated.items.some((item) => item.id === created.id)).toBe(true);

    const on = data<{ account: Account; changed: boolean }>(
      await call('portalA', 'POST', `/${created.id}/reactivate`, {}),
    );
    expect(on).toMatchObject({
      changed: true,
      account: { status: 'ACTIVE', access: 'CAN_SIGN_IN' },
    });
    expect((await login(created.email, password)).statusCode).toBe(200);

    const history = data<{ available: boolean; entries: { action: string; details: object }[] }>(
      await call('portalA', 'GET', `/${created.id}/history`),
    );
    expect(history.available).toBe(true);
    const actions = history.entries.map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'school-admins.account.created',
        'school-admins.account.deactivated',
        'school-admins.account.reactivated',
      ]),
    );
    const deactivation = history.entries.find(
      (entry) => entry.action === 'school-admins.account.deactivated',
    );
    expect(deactivation?.details).toEqual({ reason: 'Left the school', sessionsRevoked: 1 });
  });

  it('starts the normal reset workflow without exposing the link, with a cooldown', async () => {
    const created = data<{ account: Account }>(
      await call('portalA', 'POST', '/', newAdmin(schools.a2 ?? '')),
      201,
    ).account;
    // Not accepted yet: the invitation is the way in, not a reset.
    expect((await call('portalA', 'POST', `/${created.id}/password-reset`)).statusCode).toBe(409);
    await accept(tokenIn(outbox().at(-1)?.text), 'Amber-Valley-Bridge-11');

    const reset = await call('portalA', 'POST', `/${created.id}/password-reset`);
    const result = data<{ status: string; method: string; expiresAt: string | null }>(reset);
    expect(result).toMatchObject({ status: 'SENT', method: 'email' });
    expect(reset.body).not.toMatch(/token|reset-password\?/);
    const mail = outbox().at(-1);
    expect(mail?.to).toEqual([created.email]);
    expect(mail?.text).toMatch(/reset-password\?token=/);

    expect((await call('portalA', 'POST', `/${created.id}/password-reset`)).statusCode).toBe(429);
  });
});
