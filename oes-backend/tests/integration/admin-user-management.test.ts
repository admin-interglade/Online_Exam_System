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
 * Portal Admin and Organization Admin management (ADR 0017) against PostgreSQL. Set
 * TEST_DATABASE_URL to enable. Calling admins are injected; invited admins sign in for real.
 *
 * Organization A: Organization Admin `ownerA` (+ others invited by the tests). Organization B:
 * `ownerB`. Organization C: two Organization Admins for the concurrency test. Organization D: a
 * single Organization Admin, for the last-admin rule.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin-users';

interface Envelope<T> {
  data: T;
}
interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface Admin {
  id: string;
  name: string | null;
  email: string;
  mobile: string;
  role: 'PORTAL_ADMIN' | 'ORGANIZATION_ADMIN';
  status: 'ACTIVE' | 'INVITATION_PENDING' | 'INACTIVE';
  invitation: { status: string; expiresAt: string; canResend: boolean } | null;
  isSelf: boolean;
  lastActiveOrganizationAdmin: boolean;
  contactEditable: boolean;
  allowedActions: string[];
}
interface AdminPage {
  items: Admin[];
  page: { totalItems: number };
}

describe.skipIf(!url)('Admin user management API (PostgreSQL)', () => {
  const orgs = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID() };
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let cookieName: string;
  let sequence = 0;

  async function createUser(
    role: Role,
    organizationId: string,
    schoolId: string | null = null,
  ): Promise<Principal> {
    sequence += 1;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        display_name: `Seeded ${role} ${String(sequence)}`,
        email: `aum.${run}.${String(sequence)}@example.com`,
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
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  const id = (who: string) => principals.get(who)?.userId ?? '';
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
  const newAdmin = (overrides: Record<string, unknown> = {}) => {
    counter += 1;
    return {
      name: `Invited Admin ${String(counter)}`,
      email: `invited.${run}.${String(counter)}@org.example`,
      mobile: `+91 94${run}${String(counter).padStart(3, '0')}`,
      role: 'PORTAL_ADMIN',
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
  async function auditActions(resourceId: string | null, organizationId: string) {
    let query = database.db
      .selectFrom('audit_events')
      .select(['action', 'outcome', 'metadata', 'actor_id'])
      .where('organization_id', '=', organizationId);
    if (resourceId) query = query.where('resource_id', '=', resourceId);
    return query.orderBy('occurred_at').execute();
  }

  /** Invites an admin as `who`, accepts the invitation and returns the account. */
  async function invitedAndAccepted(who: string, body: Record<string, unknown>, password: string) {
    const account = data<{ account: Admin }>(await call(who, 'POST', '/', body), 201).account;
    expect((await accept(tokenIn(outbox().at(-1)?.text), password)).statusCode).toBe(200);
    return account;
  }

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
    for (const org of Object.values(orgs)) await createTestOrganization(database.db, org);
    const school = await database.db
      .insertInto('schools')
      .values({ organization_id: orgs.a, name: `AUM School ${run}` })
      .returning('id')
      .executeTakeFirstOrThrow();

    principals.set('ownerA', await createUser(ROLES.ORGANIZATION_ADMIN, orgs.a));
    principals.set('ownerB', await createUser(ROLES.ORGANIZATION_ADMIN, orgs.b));
    principals.set('portalA', await createUser(ROLES.PORTAL_ADMIN, orgs.a));
    principals.set('schoolAdminA', await createUser(ROLES.SCHOOL_ADMIN, orgs.a, school.id));
    principals.set('student', await createUser(ROLES.STUDENT, orgs.a));
    principals.set('c1', await createUser(ROLES.ORGANIZATION_ADMIN, orgs.c));
    principals.set('c2', await createUser(ROLES.ORGANIZATION_ADMIN, orgs.c));
    principals.set('d1', await createUser(ROLES.ORGANIZATION_ADMIN, orgs.d));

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

  // --- access -------------------------------------------------------------------------------

  it('is for Organization Admins only, within their organization', async () => {
    expect((await call(null, 'GET', '/')).statusCode).toBe(401);
    for (const who of ['portalA', 'schoolAdminA', 'student']) {
      expect((await call(who, 'GET', '/')).statusCode, who).toBe(403);
      expect((await call(who, 'POST', '/', newAdmin())).statusCode, who).toBe(403);
    }
    expect((await call('ownerA', 'GET', `/?organizationId=${orgs.b}`)).statusCode).toBe(400);
    expect((await call('ownerA', 'GET', `/${id('portalA')}?x=1`)).statusCode).toBe(400);
    // Another organization's admin does not exist for this caller.
    expect((await call('ownerA', 'GET', `/${id('ownerB')}`)).statusCode).toBe(404);
    expect((await call('ownerA', 'POST', `/${id('ownerB')}/deactivate`, {})).statusCode).toBe(404);
    // School Admins and students are not managed here.
    expect((await call('ownerA', 'GET', `/${id('schoolAdminA')}`)).statusCode).toBe(404);
    expect((await call('ownerA', 'GET', `/${id('student')}`)).statusCode).toBe(404);
    // Only the two central roles can be given.
    expect((await call('ownerA', 'POST', '/', newAdmin({ role: 'SCHOOL_ADMIN' }))).statusCode).toBe(
      400,
    );

    const page = data<AdminPage>(await call('ownerA', 'GET', '/?pageSize=100'));
    const ids = page.items.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([id('ownerA'), id('portalA')]));
    expect(ids).not.toContain(id('ownerB'));
    expect(ids).not.toContain(id('schoolAdminA'));
    expect(page.items.find((item) => item.id === id('ownerA'))?.isSelf).toBe(true);
  });

  // --- invitation ------------------------------------------------------------------------------

  it('invites by email, replays an identical retry, refuses duplicates, and activates on acceptance', async () => {
    const body = newAdmin({ name: `Priya ${run}` });
    const sentBefore = outbox().length;
    const created = data<{ account: Admin; replayed: boolean }>(
      await call('ownerA', 'POST', '/', body),
      201,
    );
    expect(created.replayed).toBe(false);
    expect(created.account).toMatchObject({
      name: `Priya ${run}`,
      role: 'PORTAL_ADMIN',
      status: 'INVITATION_PENDING',
      contactEditable: true,
      invitation: { status: 'SENT' },
    });
    expect(created.account.allowedActions).not.toContain('RESET_PASSWORD');
    expect(outbox().length).toBe(sentBefore + 1);
    const mail = outbox().at(-1);
    expect(mail?.to).toEqual([body.email]);
    expect(mail?.subject).toContain('Portal Admin');
    // The token travels only in the email, never in the API.
    expect(JSON.stringify(created)).not.toMatch(/token/i);

    const replay = data<{ account: Admin; replayed: boolean }>(
      await call('ownerA', 'POST', '/', body),
    );
    expect(replay).toMatchObject({ replayed: true, account: { id: created.account.id } });
    expect(outbox().length).toBe(sentBefore + 1);

    const sameEmail = await call('ownerA', 'POST', '/', { ...newAdmin(), email: body.email });
    expect(sameEmail.statusCode).toBe(409);
    expect(errorOf(sameEmail)).toMatchObject({ code: 'ACCOUNT_ALREADY_EXISTS' });
    expect(errorOf(sameEmail).details?.[0]?.field).toBe('body.email');
    const studentEmail = await database.db
      .selectFrom('users')
      .select('email')
      .where('id', '=', id('student'))
      .executeTakeFirstOrThrow();
    expect(
      (await call('ownerA', 'POST', '/', newAdmin({ email: studentEmail.email }))).statusCode,
    ).toBe(409);
    expect(
      (await auditActions(null, orgs.a)).some(
        (event) =>
          event.action === 'admin-users.request.rejected' &&
          (event.metadata as { reason?: string }).reason === 'DUPLICATE_ACCOUNT',
      ),
    ).toBe(true);

    const password = 'Quiet-Harbour-Lantern-7';
    expect((await accept(tokenIn(mail?.text), password)).statusCode).toBe(200);
    const active = data<Admin>(await call('ownerA', 'GET', `/${created.account.id}`));
    expect(active).toMatchObject({ status: 'ACTIVE', contactEditable: false });
    expect(active.allowedActions).toContain('RESET_PASSWORD');
    expect((await login(body.email, password)).statusCode).toBe(200);

    // Search and filters.
    const search = data<AdminPage>(
      await call('ownerA', 'GET', `/?q=${encodeURIComponent(`priya ${run}`)}`),
    );
    expect(search.items.map((item) => item.id)).toEqual([created.account.id]);
    const portal = data<AdminPage>(await call('ownerA', 'GET', '/?role=PORTAL_ADMIN&pageSize=100'));
    expect(portal.items.every((item) => item.role === 'PORTAL_ADMIN')).toBe(true);
    data<{ account: Admin }>(await call('ownerA', 'POST', '/', newAdmin()), 201);
    const pending = data<AdminPage>(
      await call('ownerA', 'GET', '/?status=INVITATION_PENDING&pageSize=100'),
    );
    expect(pending.items.length).toBeGreaterThan(0);
    expect(pending.items.every((item) => item.status === 'INVITATION_PENDING')).toBe(true);
    const sorted = data<AdminPage>(await call('ownerA', 'GET', '/?sort=-createdAt&pageSize=2'));
    expect(sorted.items).toHaveLength(2);
  });

  it('edits the name and role; contact details only before acceptance, voiding the old link', async () => {
    const body = newAdmin();
    const pending = data<{ account: Admin }>(await call('ownerA', 'POST', '/', body), 201).account;
    const oldToken = tokenIn(outbox().at(-1)?.text);
    const corrected = data<Admin>(
      await call('ownerA', 'PATCH', `/${pending.id}`, {
        name: 'Corrected Name',
        email: `corrected.${run}@org.example`,
      }),
    );
    expect(corrected).toMatchObject({
      name: 'Corrected Name',
      email: `corrected.${run}@org.example`,
    });
    // The link sent to the old address no longer works.
    expect((await accept(oldToken, 'Copper-Field-Window-5')).statusCode).toBe(400);

    data<Admin>(await call('ownerA', 'POST', `/${pending.id}/invitation`), 200);
    expect(outbox().at(-1)?.to).toEqual([`corrected.${run}@org.example`]);
    // Within the cooldown a second send is refused.
    const again = await call('ownerA', 'POST', `/${pending.id}/invitation`);
    expect(again.statusCode).toBe(429);
    expect(again.headers['retry-after']).toBeDefined();
    expect((await accept(tokenIn(outbox().at(-1)?.text), 'Copper-Field-Window-5')).statusCode).toBe(
      200,
    );

    const locked = await call('ownerA', 'PATCH', `/${pending.id}`, {
      email: `later.${run}@org.example`,
    });
    expect(locked.statusCode).toBe(409);
    expect((await call('ownerA', 'POST', `/${pending.id}/invitation`)).statusCode).toBe(409);
    // Refused edits and re-sends are audited too (cooldown, locked contact, accepted invitation).
    const refusals = (await auditActions(pending.id, orgs.a))
      .filter((event) => event.action === 'admin-users.request.rejected')
      .map((event) => event.metadata as unknown as { attempted: string; reason: string });
    expect(refusals).toEqual(
      expect.arrayContaining([
        { attempted: 'resend-invitation', reason: 'INVITATION_RESEND_COOLDOWN' },
        { attempted: 'update', reason: 'CONFLICT' },
        { attempted: 'resend-invitation', reason: 'CONFLICT' },
      ]),
    );

    const promoted = data<Admin>(
      await call('ownerA', 'PATCH', `/${pending.id}`, {
        role: 'ORGANIZATION_ADMIN',
        reason: 'Finance lead',
      }),
    );
    expect(promoted.role).toBe('ORGANIZATION_ADMIN');
    const roles = await database.db
      .selectFrom('user_roles')
      .select('role_code')
      .where('user_id', '=', pending.id)
      .execute();
    expect(roles.map((row) => row.role_code)).toEqual(['ORGANIZATION_ADMIN']);
    expect((await call('ownerA', 'PATCH', `/${pending.id}`, {})).statusCode).toBe(400);
    expect((await call('ownerA', 'PATCH', `/${pending.id}`, { reason: 'x' })).statusCode).toBe(400);

    const history = data<{ entries: { action: string; details: Record<string, unknown> }[] }>(
      await call('ownerA', 'GET', `/${pending.id}/history`),
    );
    const actions = history.entries.map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'admin-users.account.invited',
        'admin-users.invitation.sent',
        'admin-users.account.updated',
        'admin-users.role.changed',
      ]),
    );
    expect(
      history.entries.find((entry) => entry.action === 'admin-users.role.changed')?.details,
    ).toMatchObject({
      fromRole: 'PORTAL_ADMIN',
      toRole: 'ORGANIZATION_ADMIN',
      reason: 'Finance lead',
    });
  });

  // --- deactivation and password reset ---------------------------------------------------------

  it('deactivates (sessions end, sign-in refused), reactivates, and resets passwords by email', async () => {
    const body = newAdmin();
    const password = 'Velvet-Orchard-Signal-9';
    const account = await invitedAndAccepted('ownerA', body, password);
    const signedIn = await login(body.email, password);
    const cookie = signedIn.cookies.find((item) => item.name === cookieName)?.value ?? '';
    const me = () =>
      app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: { [cookieName]: cookie } });
    expect((await me()).statusCode).toBe(200);

    const off = data<{ account: Admin; changed: boolean; sessionsRevoked: number }>(
      await call('ownerA', 'POST', `/${account.id}/deactivate`, { reason: 'Contract ended' }),
    );
    expect(off).toMatchObject({
      changed: true,
      sessionsRevoked: 1,
      account: { status: 'INACTIVE' },
    });
    expect(off.account.allowedActions).toEqual(['EDIT', 'CHANGE_ROLE', 'REACTIVATE']);
    expect((await me()).statusCode).toBe(401);
    expect((await login(body.email, password)).statusCode).toBe(403);
    expect((await call('ownerA', 'POST', `/${account.id}/password-reset`)).statusCode).toBe(409);
    const again = data<{ changed: boolean }>(
      await call('ownerA', 'POST', `/${account.id}/deactivate`, {}),
    );
    expect(again.changed).toBe(false);
    const inactive = data<AdminPage>(await call('ownerA', 'GET', '/?status=INACTIVE&pageSize=100'));
    expect(inactive.items.map((item) => item.id)).toContain(account.id);

    const on = data<{ account: Admin; changed: boolean }>(
      await call('ownerA', 'POST', `/${account.id}/reactivate`, {}),
    );
    expect(on).toMatchObject({ changed: true, account: { status: 'ACTIVE' } });
    expect((await login(body.email, password)).statusCode).toBe(200);

    const reset = await call('ownerA', 'POST', `/${account.id}/password-reset`);
    expect(data<{ status: string; method: string }>(reset)).toMatchObject({
      status: 'SENT',
      method: 'email',
    });
    expect(reset.body).not.toMatch(/token|reset-password\?/);
    expect(outbox().at(-1)?.to).toEqual([body.email]);
    expect(outbox().at(-1)?.text).toMatch(/reset-password\?token=/);
    expect((await call('ownerA', 'POST', `/${account.id}/password-reset`)).statusCode).toBe(429);

    const events = (await auditActions(account.id, orgs.a)).map((event) => event.action);
    expect(events).toEqual(
      expect.arrayContaining([
        'admin-users.account.deactivated',
        'admin-users.account.reactivated',
        'admin-users.password-reset.requested',
      ]),
    );
    // A pending invitation cannot use a reset.
    const pending = data<{ account: Admin }>(await call('ownerA', 'POST', '/', newAdmin()), 201);
    expect((await call('ownerA', 'POST', `/${pending.account.id}/password-reset`)).statusCode).toBe(
      409,
    );
  });

  // --- the last Organization Admin -------------------------------------------------------------

  it('never leaves an organization without an Organization Admin who can sign in', async () => {
    const self = data<Admin>(await call('d1', 'GET', `/${id('d1')}`));
    expect(self).toMatchObject({ isSelf: true, lastActiveOrganizationAdmin: true });
    expect(self.allowedActions).not.toContain('DEACTIVATE');
    expect(self.allowedActions).not.toContain('CHANGE_ROLE');

    const deactivateSelf = await call('d1', 'POST', `/${id('d1')}/deactivate`, {});
    expect(deactivateSelf.statusCode).toBe(409);
    expect(errorOf(deactivateSelf).code).toBe('LAST_ORGANIZATION_ADMIN');
    const demoteSelf = await call('d1', 'PATCH', `/${id('d1')}`, { role: 'PORTAL_ADMIN' });
    expect(errorOf(demoteSelf).code).toBe('LAST_ORGANIZATION_ADMIN');

    // A pending invitee does not count: they cannot sign in yet.
    const body = newAdmin({ role: 'ORGANIZATION_ADMIN' });
    const invitee = data<{ account: Admin }>(await call('d1', 'POST', '/', body), 201).account;
    expect(invitee.lastActiveOrganizationAdmin).toBe(false);
    expect((await call('d1', 'POST', `/${id('d1')}/deactivate`, {})).statusCode).toBe(409);

    // Once they accept, either may go; the remaining one is protected again.
    expect((await accept(tokenIn(outbox().at(-1)?.text), 'Harbor-Cinder-Maple-4')).statusCode).toBe(
      200,
    );
    const now = data<Admin>(await call('d1', 'GET', `/${id('d1')}`));
    expect(now.lastActiveOrganizationAdmin).toBe(false);
    expect(now.allowedActions).toContain('DEACTIVATE');
    data(await call('d1', 'PATCH', `/${id('d1')}`, { role: 'PORTAL_ADMIN' }));
    const remaining = data<Admin>(await call('d1', 'GET', `/${invitee.id}`));
    expect(remaining.lastActiveOrganizationAdmin).toBe(true);
    expect((await call('d1', 'POST', `/${invitee.id}/deactivate`, {})).statusCode).toBe(409);
    // (d1 is now a Portal Admin in the database; the injected principal still says otherwise.)

    const rejected = (await auditActions(null, orgs.d)).filter(
      (event) => event.action === 'admin-users.request.rejected',
    );
    expect(
      rejected.map((event) => (event.metadata as unknown as { attempted: string }).attempted),
    ).toEqual(expect.arrayContaining(['deactivate', 'change-role']));
    expect(
      rejected.every(
        (event) =>
          (event.metadata as unknown as { reason: string }).reason === 'LAST_ORGANIZATION_ADMIN',
      ),
    ).toBe(true);
  });

  it('lets only one of two simultaneous deactivations of the last two Organization Admins succeed', async () => {
    for (let round = 0; round < 3; round += 1) {
      const [first, second] = await Promise.all([
        call('c1', 'POST', `/${id('c2')}/deactivate`, {}),
        call('c2', 'POST', `/${id('c1')}/deactivate`, {}),
      ]);
      const statuses = [first.statusCode, second.statusCode].sort();
      expect(statuses, `round ${String(round)}`).toEqual([200, 409]);
      const active = await database.db
        .selectFrom('users')
        .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
        .select('users.id')
        .where('users.organization_id', '=', orgs.c)
        .where('user_roles.role_code', '=', 'ORGANIZATION_ADMIN')
        .where('users.status', '=', 'ACTIVE')
        .execute();
      expect(active).toHaveLength(1);
      // Restore for the next round.
      const off = first.statusCode === 200 ? 'c2' : 'c1';
      const by = off === 'c2' ? 'c1' : 'c2';
      data(await call(by, 'POST', `/${id(off)}/reactivate`, {}));
    }

    // Simultaneous demotions are serialized the same way.
    const [first, second] = await Promise.all([
      call('c1', 'PATCH', `/${id('c1')}`, { role: 'PORTAL_ADMIN' }),
      call('c2', 'PATCH', `/${id('c2')}`, { role: 'PORTAL_ADMIN' }),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
  });
});
