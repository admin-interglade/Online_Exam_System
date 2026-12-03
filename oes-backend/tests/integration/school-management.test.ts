import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import { ProviderError } from '../../src/integrations/errors.js';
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
 * School management and School Admin onboarding (ADR 0008) against a real PostgreSQL database.
 * Set TEST_DATABASE_URL to enable. Portal Admins are injected with an `x-test-user` header;
 * the onboarded School Admin signs in for real (invitation → password → login → session).
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/schools';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

interface Envelope<T> {
  data: T;
}
interface ErrorEnvelope {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface School {
  id: string;
  code: string;
  name: string;
  board: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  grades: number[];
  status: 'ACTIVE' | 'DEACTIVATED';
  logo: { id: string; contentType: string; sizeBytes: number } | null;
}
interface Invitation {
  status: string;
  sendCount: number;
  canResend: boolean;
  resendAvailableAt: string | null;
}
interface SchoolAdmin {
  id: string;
  role: string;
  schoolId: string;
  email: string;
  invitation: Invitation | null;
}

describe.skipIf(!url)('school management API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let sessionCookieName: string;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;

  async function createUser(role: Role, organizationId: string): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `sm.${run}.${n}@example.com`,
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
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  const call = (
    who: string | null,
    method: string,
    path: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url: `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}), ...headers },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorEnvelope>().error;

  const outbox = () => {
    const { email } = app.deps.integrations;
    if (!(email instanceof MockEmailProvider)) throw new Error('expected the mock email adapter');
    return email.outbox;
  };
  const tokenFrom = (text: string) => /[?&]token=([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? '';

  const validSchool = (overrides: Record<string, unknown> = {}) => ({
    requestId: randomUUID(),
    codeSource: 'MANUAL',
    code: `t-${run}-${String((sequence += 1))}`,
    name: `Green Valley ${run} ${String(sequence)}`,
    board: 'CBSE',
    address: '12 Lake Road',
    city: 'Pune',
    state: 'Maharashtra',
    contactPerson: 'Asha Rao',
    email: 'Office@GreenValley.example',
    phone: '+91 20 2345-6789',
    grades: [8, 6, 7, 6].slice(0, 3),
    ...overrides,
  });

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      AUTH_INVITATION_RESEND_COOLDOWN_SECONDS: '60',
      SCHOOLS_EXPORT_MAX_ROWS: '50',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);

    principals.set('portalA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('portalB', await createUser(ROLES.PORTAL_ADMIN, orgB));
    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    const student = await createUser(ROLES.STUDENT, orgA);
    principals.set('studentA', { ...student, tenant: null });

    const config = testConfig(env);
    const real = new DbSessionResolver({ db: database.db, config });
    const built = await buildTestApp({
      env,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          if (typeof who === 'string') return Promise.resolve(principals.get(who) ?? null);
          return real.resolve(request);
        },
      },
    });
    app = built.app;
    sessionCookieName = built.config.security.session.cookieName;
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('requires a session and the schools:manage permission (Portal and Organization Admins)', async () => {
    expect((await call(null, 'GET', '/')).statusCode).toBe(401);
    const denied = await call('studentA', 'GET', '/');
    expect(denied.statusCode).toBe(403);
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'auth.access.denied' &&
          event.metadata.reason === 'missing-permission schools:manage',
      ),
    ).toBe(true);
    expect((await call('orgAdminA', 'GET', '/')).statusCode).toBe(200);
    const options = data<{ boards: { code: string }[]; grades: number[]; states: string[] }>(
      await call('portalA', 'GET', '/options'),
    );
    expect(options.boards.map((board) => board.code)).toContain('CBSE');
    expect(options.grades).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(options.states).toContain('Karnataka');
  });

  it('creates a school, normalizes values, and replays a retried request', async () => {
    const body = validSchool();
    const created = await call('portalA', 'POST', '/', body);
    const school = data<School>(created, 201);
    expect(school.code).toBe(body.code.toUpperCase());
    expect(school.grades).toEqual([6, 7, 8]);
    expect(school.phone).toBe('+912023456789');
    expect(school.status).toBe('ACTIVE');
    expect(auditEvents.some((event) => event.action === 'schools.school.created')).toBe(true);

    // Same requestId (double click, network retry): the same school, no duplicate.
    const replay = data<School>(await call('portalA', 'POST', '/', body), 200);
    expect(replay.id).toBe(school.id);
    const page = data<{ page: { totalItems: number } }>(
      await call('portalA', 'GET', `/?q=${encodeURIComponent(body.code)}`),
    );
    expect(page.page.totalItems).toBe(1);

    // Another organization cannot see it.
    expect((await call('portalB', 'GET', `/${school.id}`)).statusCode).toBe(404);
  });

  it('rejects duplicate manual codes and names, invalid fields, and unknown fields', async () => {
    const first = data<School>(await call('portalA', 'POST', '/', validSchool()), 201);
    const sameCode = await call(
      'portalA',
      'POST',
      '/',
      validSchool({ code: first.code.toLowerCase() }),
    );
    expect(sameCode.statusCode).toBe(409);
    expect(errorOf(sameCode).code).toBe('SCHOOL_CODE_TAKEN');
    const sameName = await call(
      'portalA',
      'POST',
      '/',
      validSchool({ name: first.name.toUpperCase() }),
    );
    expect(errorOf(sameName).code).toBe('SCHOOL_NAME_TAKEN');
    // The code is unique per organization only.
    expect((await call('portalB', 'POST', '/', validSchool({ code: first.code }))).statusCode).toBe(
      201,
    );

    const invalid = await call(
      'portalA',
      'POST',
      '/',
      validSchool({
        email: 'not-an-email',
        phone: '12',
        grades: [],
        state: 'Atlantis',
        board: 'XYZ',
        code: '-bad',
        extra: true,
      }),
    );
    expect(invalid.statusCode).toBe(400);
    const fields = (errorOf(invalid).details ?? []).map((detail) => detail.field);
    for (const field of [
      'body.email',
      'body.phone',
      'body.grades',
      'body.state',
      'body.board',
      'body.code',
    ]) {
      expect(fields).toContain(field);
    }
  });

  it('suggests free codes, checks availability, and regenerates a generated code taken meanwhile', async () => {
    const { code } = data<{ code: string }>(await call('portalA', 'GET', '/code-suggestion'));
    expect(code).toMatch(/^SCH-[A-Z2-9]{6}$/);
    expect(
      data<{ available: boolean }>(await call('portalA', 'GET', `/code-availability?code=${code}`))
        .available,
    ).toBe(true);

    // Someone else takes the suggested code before this form is submitted.
    data<School>(await call('portalA', 'POST', '/', validSchool({ code })), 201);
    expect(
      data<{ available: boolean }>(await call('portalA', 'GET', `/code-availability?code=${code}`))
        .available,
    ).toBe(false);
    const generated = data<School>(
      await call('portalA', 'POST', '/', validSchool({ code, codeSource: 'GENERATED' })),
      201,
    );
    expect(generated.code).not.toBe(code);
    expect(generated.code).toMatch(/^SCH-/);
  });

  it('uploads a logo by magic bytes, attaches it, serves it, and refuses other files', async () => {
    const upload = await call('portalA', 'POST', '/logos', PNG, { 'content-type': 'image/png' });
    const logo = data<{ id: string; contentType: string }>(upload, 201);
    expect(logo.contentType).toBe('image/png');

    const pretending = await call('portalA', 'POST', '/logos', Buffer.from('<svg></svg>'), {
      'content-type': 'image/png',
    });
    expect(pretending.statusCode).toBe(415);
    const mismatch = await call('portalA', 'POST', '/logos', PNG, { 'content-type': 'image/jpeg' });
    expect(mismatch.statusCode).toBe(400);
    const svg = await call('portalA', 'POST', '/logos', '<svg/>', {
      'content-type': 'image/svg+xml',
    });
    expect(svg.statusCode).toBe(415);

    // Another organization cannot attach this logo.
    const foreign = await call('portalB', 'POST', '/', validSchool({ logoId: logo.id }));
    expect(foreign.statusCode).toBe(400);

    const school = data<School>(
      await call('portalA', 'POST', '/', validSchool({ logoId: logo.id })),
      201,
    );
    expect(school.logo?.id).toBe(logo.id);
    const image = await call('portalA', 'GET', `/${school.id}/logo`);
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');

    // Remove it again.
    const removed = data<School>(await call('portalA', 'PATCH', `/${school.id}`, { logoId: null }));
    expect(removed.logo).toBeNull();
    expect((await call('portalA', 'GET', `/${school.id}/logo`)).statusCode).toBe(404);
  });

  it('edits details but never the code, and validates edits', async () => {
    const school = data<School>(await call('portalA', 'POST', '/', validSchool()), 201);
    const edited = data<School>(
      await call('portalA', 'PATCH', `/${school.id}`, { city: 'Nashik', grades: [12, 11] }),
    );
    expect(edited.city).toBe('Nashik');
    expect(edited.grades).toEqual([11, 12]);
    expect(edited.code).toBe(school.code);
    expect((await call('portalA', 'PATCH', `/${school.id}`, { code: 'NEW-CODE' })).statusCode).toBe(
      400,
    );
    expect((await call('portalA', 'PATCH', `/${school.id}`, {})).statusCode).toBe(400);
    expect((await call('portalB', 'PATCH', `/${school.id}`, { city: 'X' })).statusCode).toBe(404);
  });

  it('searches, filters, pages and exports the list as CSV', async () => {
    const tag = `Filter ${run}`;
    for (const [index, city] of ['Mysuru', 'Mysuru', 'Hubli'].entries()) {
      data<School>(
        await call(
          'portalA',
          'POST',
          '/',
          validSchool({
            name: `${tag} ${String(index)}`,
            city,
            state: 'Karnataka',
            board: 'CISCE',
          }),
        ),
        201,
      );
    }
    const page = data<{ items: School[]; page: { totalItems: number; totalPages: number } }>(
      await call(
        'portalA',
        'GET',
        `/?q=${encodeURIComponent(tag)}&city=mysuru&pageSize=1&sort=-name`,
      ),
    );
    expect(page.page).toMatchObject({ totalItems: 2, totalPages: 2 });
    expect(page.items[0]?.name).toBe(`${tag} 1`);
    expect(
      data<{ page: { totalItems: number } }>(
        await call('portalA', 'GET', `/?q=${encodeURIComponent(tag)}&board=CISCE&state=Karnataka`),
      ).page.totalItems,
    ).toBe(3);
    // `%` is literal, not a wildcard.
    expect(
      data<{ page: { totalItems: number } }>(await call('portalA', 'GET', '/?q=%25%25%25')).page
        .totalItems,
    ).toBe(0);
    expect((await call('portalA', 'GET', '/?status=MAYBE')).statusCode).toBe(400);

    const csv = await call('portalA', 'GET', `/export?q=${encodeURIComponent(tag)}`);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="schools-/);
    const lines = csv.body
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('School code');
    expect(auditEvents.some((event) => event.action === 'schools.list.exported')).toBe(true);
    // Over the configured maximum (50 here): refused, not truncated.
    for (let index = 0; index < 50; index += 1) {
      await call('portalA', 'POST', '/', validSchool());
    }
    expect((await call('portalA', 'GET', '/export')).statusCode).toBe(400);
  });

  it('neutralizes spreadsheet formulas in the export', async () => {
    const school = data<School>(
      await call(
        'portalA',
        'POST',
        '/',
        validSchool({ name: `=HYPERLINK("x") ${run}`, city: '+cmd' }),
      ),
      201,
    );
    const csv = await call('portalA', 'GET', `/export?q=${encodeURIComponent(school.code)}`);
    expect(csv.body).toContain(`"'=HYPERLINK(""x"") ${run}"`);
    expect(csv.body).toContain(",'+cmd,");
  });

  it('onboards a School Admin: invitation, accept, sign in; deactivation revokes access only for admins', async () => {
    const school = data<School>(await call('portalA', 'POST', '/', validSchool()), 201);
    const adminEmail = `head.${run}@school.example`;
    const body = { name: 'Head Teacher', email: adminEmail, mobile: `+91 99${run}123` };

    const created = data<{ admin: SchoolAdmin; replayed: boolean }>(
      await call('portalA', 'POST', `/${school.id}/admins`, body),
      201,
    );
    expect(created.replayed).toBe(false);
    expect(created.admin).toMatchObject({ role: 'SCHOOL_ADMIN', schoolId: school.id });
    expect(created.admin.invitation).toMatchObject({
      status: 'SENT',
      sendCount: 1,
      canResend: false,
    });
    const message = outbox().at(-1);
    expect(message?.to).toEqual([adminEmail]);
    const token = tokenFrom(message?.text ?? '');
    expect(token).not.toBe('');

    // A retried submit returns the same admin; another school cannot reuse the email.
    const replay = data<{ admin: SchoolAdmin; replayed: boolean }>(
      await call('portalA', 'POST', `/${school.id}/admins`, body),
      200,
    );
    expect(replay).toMatchObject({ replayed: true, admin: { id: created.admin.id } });
    const other = data<School>(await call('portalA', 'POST', '/', validSchool()), 201);
    const taken = await call('portalA', 'POST', `/${other.id}/admins`, body);
    expect(taken.statusCode).toBe(409);
    expect(errorOf(taken).code).toBe('ACCOUNT_ALREADY_EXISTS');
    // The school in the path decides the association; another organization gets 404.
    expect((await call('portalB', 'POST', `/${school.id}/admins`, body)).statusCode).toBe(404);

    // Cooldown stops an accidental double send.
    const tooSoon = await call(
      'portalA',
      'POST',
      `/${school.id}/admins/${created.admin.id}/invitation`,
    );
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.headers['retry-after']).toBeDefined();

    // Cannot sign in before accepting.
    const login = (password: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { origin: ALLOWED_ORIGIN },
        payload: { identifier: adminEmail, password },
      });
    const password = 'Lighthouse-Orchard-42';
    expect((await login(password)).statusCode).toBe(401);

    const accept = (payload: unknown) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/invitations/accept',
        headers: { origin: ALLOWED_ORIGIN },
        payload,
      });
    expect(
      (await accept({ token: 'x'.repeat(43), newPassword: password, confirmPassword: password }))
        .statusCode,
    ).toBe(400);
    const accepted = await accept({ token, newPassword: password, confirmPassword: password });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const reused = await accept({ token, newPassword: password, confirmPassword: password });
    expect(errorOf(reused).code).toBe('INVITATION_INVALID');

    const admins = data<SchoolAdmin[]>(await call('portalA', 'GET', `/${school.id}/admins`));
    expect(admins[0]?.invitation).toMatchObject({ status: 'ACCEPTED', canResend: false });
    expect(
      (await call('portalA', 'POST', `/${school.id}/admins/${created.admin.id}/invitation`))
        .statusCode,
    ).toBe(409);

    // Signs in for real; the session works.
    const signedIn = await login(password);
    expect(signedIn.statusCode, signedIn.body).toBe(200);
    const cookie = signedIn.cookies.find((item) => item.name === sessionCookieName)?.value ?? '';
    const me = () =>
      app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        cookies: { [sessionCookieName]: cookie },
      });
    expect((await me()).statusCode).toBe(200);

    // A student of the school, to check it is kept.
    const studentUser = await database.db
      .insertInto('users')
      .values({
        organization_id: orgA,
        school_id: school.id,
        email: `kid.${run}@example.com`,
        mobile: `+917${run}9999`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    // Deactivate: the session ends at once and sign-in is refused; the student row stays.
    const deactivated = data<{
      school: School;
      changed: boolean;
      schoolAdminSessionsRevoked: number;
    }>(await call('portalA', 'POST', `/${school.id}/deactivate`));
    expect(deactivated).toMatchObject({
      changed: true,
      schoolAdminSessionsRevoked: 1,
      school: { status: 'DEACTIVATED' },
    });
    expect((await me()).statusCode).toBe(401);
    const refused = await login(password);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).code).toBe('ACCOUNT_DISABLED');
    const kept = await database.db
      .selectFrom('users')
      .select(['status', 'school_id'])
      .where('id', '=', studentUser.id)
      .executeTakeFirstOrThrow();
    expect(kept).toEqual({ status: 'ACTIVE', school_id: school.id });
    expect(auditEvents.some((event) => event.action === 'schools.school.deactivated')).toBe(true);
    // Idempotent; and no new admins or invitations for a deactivated school.
    expect(
      data<{ changed: boolean }>(await call('portalA', 'POST', `/${school.id}/deactivate`)).changed,
    ).toBe(false);
    const blocked = await call('portalA', 'POST', `/${school.id}/admins`, {
      ...body,
      email: `second.${run}@school.example`,
      mobile: `+91 98${run}123`,
    });
    expect(errorOf(blocked).code).toBe('SCHOOL_INACTIVE');

    // Activating restores the School Admin's access.
    data(await call('portalA', 'POST', `/${school.id}/activate`));
    expect((await login(password)).statusCode).toBe(200);
  });

  it('keeps the account and reports a failed invitation, which can be retried at once', async () => {
    const school = data<School>(await call('portalA', 'POST', '/', validSchool()), 201);
    const spy = vi
      .spyOn(app.deps.integrations.email, 'send')
      .mockRejectedValueOnce(new ProviderError('email', 'timeout'));
    const created = data<{ admin: SchoolAdmin }>(
      await call('portalA', 'POST', `/${school.id}/admins`, {
        name: 'Second Head',
        email: `fail.${run}@school.example`,
        mobile: `+91 97${run}123`,
      }),
      201,
    );
    spy.mockRestore();
    expect(created.admin.invitation).toMatchObject({ status: 'FAILED', canResend: true });
    expect(auditEvents.some((event) => event.action === 'school-admins.invitation.failed')).toBe(
      true,
    );

    const retried = data<SchoolAdmin>(
      await call('portalA', 'POST', `/${school.id}/admins/${created.admin.id}/invitation`),
    );
    expect(retried.invitation).toMatchObject({ status: 'SENT', sendCount: 2 });
    expect(
      (await call('portalA', 'POST', `/${school.id}/admins/${randomUUID()}/invitation`)).statusCode,
    ).toBe(404);
  });
});
