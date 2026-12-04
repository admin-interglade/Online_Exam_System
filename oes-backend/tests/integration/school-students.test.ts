import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import type { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import type { MockSmsProvider } from '../../src/integrations/sms/sms-provider.js';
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
 * School student registration and management (ADR 0013) against PostgreSQL. Set
 * TEST_DATABASE_URL to enable.
 *
 * Organization A: School A1 (the caller's), School A2 (a peer). Organization B: School B1. Two
 * categories in organization A split students by age (under 14 / 14 and over), so a date of
 * birth correction moves a student between them.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/school-admin/students';
const HOUR = 3_600_000;

interface Envelope<T> {
  data: T;
}

interface Detail {
  id: string;
  name: string;
  email: string;
  mobile: string;
  grade: number;
  dateOfBirth: string;
  status: string;
  activation: string;
  consent: string | null;
  registeredBySchool: boolean;
  category: { status: string; id: string | null; name: string | null; reviewReason: string | null };
  school: { id: string; name: string };
  activationDetails: {
    status: string;
    email: string | null;
    sms: string | null;
    sendCount: number;
    canResend: boolean;
  };
  consentDetails: { status: string | null; guardianName: string | null };
  guardianEmail: string | null;
  contactEditable: boolean;
  allowedActions: string[];
  deactivation: { reason: string | null } | null;
}

/** Date of birth for someone exactly `years` old today (born 1 January). */
function bornYearsAgo(years: number): string {
  return `${String(new Date().getUTCFullYear() - years)}-01-01`;
}

describe.skipIf(!url)('School student registration and management (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let email: Pick<MockEmailProvider, 'outbox'>;
  let sms: Pick<MockSmsProvider, 'outbox' | 'send'>;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;
  let mobileSequence = 0;

  const id = (key: string) => ids[key] ?? '';
  const headers = (who: string | null) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
  });
  const get = (who: string | null, path: string) =>
    app.inject({ method: 'GET', url: `${BASE}${path}`, headers: headers(who) });
  const send = (method: 'POST' | 'PATCH', who: string | null, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path.startsWith('/api/') ? path : `${BASE}${path}`,
      headers: headers(who),
      ...(payload === undefined ? {} : { payload }),
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) =>
    response.json<{ error: { code: string; details?: { field?: string }[] } }>().error;

  const nextMobile = () => {
    mobileSequence += 1;
    return `+917${run}${String(mobileSequence).padStart(4, '0')}`;
  };
  const studentBody = (overrides: Record<string, unknown> = {}) => {
    sequence += 1;
    return {
      name: `Rahul Sharma ${String(sequence)}`,
      dateOfBirth: bornYearsAgo(15),
      grade: 10,
      gender: 'MALE',
      parentGuardianName: 'Parent Name',
      email: `school.student.${run}.${String(sequence)}@example.com`,
      mobile: nextMobile(),
      address: 'Pune, Maharashtra',
      guardianEmail: 'Parent@Example.com',
      guardianMobile: '+91 98765 43211',
      ...overrides,
    };
  };

  /** The activation token from the newest mock email to `to`. */
  function tokenSentTo(to: string): string {
    const message = [...email.outbox].reverse().find((item) => item.to.includes(to));
    const match = /token=([A-Za-z0-9_-]+)/.exec(message?.text ?? '');
    return match?.[1] ?? '';
  }

  async function createUser(
    role: Role,
    organizationId: string,
    schoolId: string | null,
  ): Promise<Principal> {
    sequence += 1;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `school.students.admin.${run}.${String(sequence)}@example.com`,
        mobile: nextMobile(),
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
      expiresAt: new Date(Date.now() + HOUR),
    };
  }

  /** A signed-in principal for a student created through the API. */
  function studentPrincipal(studentId: string, schoolId: string): Principal {
    return {
      userId: studentId,
      sessionId: randomUUID(),
      roles: [ROLES.STUDENT],
      permissions: permissionsForRole(ROLES.STUDENT),
      tenant: { organizationId: orgA, schoolId },
      expiresAt: new Date(Date.now() + HOUR),
    };
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();

    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);
    const school = async (organizationId: string, name: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({ organization_id: organizationId, name: `${name} ${run}` })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    ids.a1 = await school(orgA, 'Green Hill');
    ids.a2 = await school(orgA, 'Blue Lake');
    ids.b1 = await school(orgB, 'Other Org School');

    const category = async (code: string, minAge: number, maxAge: number, priority: number) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: orgA,
            code: `${code}-${run}`,
            name: `Category ${code}`,
            min_age: minAge,
            max_age: maxAge,
            min_grade: 1,
            max_grade: 12,
            priority,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    ids.junior = await category('JUNIOR', 4, 13, 1);
    ids.senior = await category('SENIOR', 14, 20, 2);

    principals.set('adminA1', await createUser(ROLES.SCHOOL_ADMIN, orgA, id('a1')));
    principals.set('adminA2', await createUser(ROLES.SCHOOL_ADMIN, orgA, id('a2')));
    principals.set('adminB1', await createUser(ROLES.SCHOOL_ADMIN, orgB, id('b1')));
    principals.set('adminNoSchool', await createUser(ROLES.SCHOOL_ADMIN, orgA, null));
    principals.set('portalAdmin', await createUser(ROLES.PORTAL_ADMIN, orgA, null));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN, orgA, null));

    const built = await buildTestApp({
      env,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
    auditEvents = built.auditSink.events;
    email = app.deps.integrations.email as unknown as Pick<MockEmailProvider, 'outbox'>;
    sms = app.deps.integrations.sms as unknown as Pick<MockSmsProvider, 'outbox' | 'send'>;

    // A student of School A2 and one of organization B, registered by their own admins.
    ids.a2Student = data<{ student: Detail }>(
      await send('POST', 'adminA2', '/', studentBody()),
      201,
    ).student.id;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access -------------------------------------------------------------------------------------

  it('answers 401 without a session and 403 to every role but a School Admin with a school', async () => {
    expect((await get(null, '/')).statusCode).toBe(401);
    expect((await send('POST', null, '/', studentBody())).statusCode).toBe(401);
    for (const who of ['portalAdmin', 'orgAdmin', 'adminNoSchool']) {
      expect((await get(who, '/')).statusCode, who).toBe(403);
      expect((await get(who, '/options')).statusCode, who).toBe(403);
      expect((await send('POST', who, '/', studentBody())).statusCode, who).toBe(403);
    }
    principals.set('someStudent', studentPrincipal(id('a2Student'), id('a2')));
    expect((await get('someStudent', '/')).statusCode).toBe(403);
    await new Promise((resolve) => setImmediate(resolve));
    expect(auditEvents.some((event) => event.action === 'auth.access.denied')).toBe(true);
  });

  it('shows the School Admin’s own school as read-only context and never accepts a school id', async () => {
    const options = data<{
      school: { id: string; name: string };
      consent: { requiredBelowAge: number };
    }>(await get('adminA1', '/options'));
    expect(options.school).toMatchObject({ id: id('a1'), name: `Green Hill ${run}` });
    expect(options.consent.requiredBelowAge).toBe(18);

    const withSchool = await send('POST', 'adminA1', '/', studentBody({ schoolId: id('a2') }));
    expect(withSchool.statusCode).toBe(400);
    expect(errorOf(withSchool).code).toBe('VALIDATION_FAILED');
    expect((await get('adminA1', `/?schoolId=${id('a2')}`)).statusCode).toBe(400);
    expect((await get('adminA1', `/options?schoolId=${id('a2')}`)).statusCode).toBe(400);
  });

  // --- registration -----------------------------------------------------------------------------

  it('registers a student into the session’s school with category, consent and activation', async () => {
    const body = studentBody({ dateOfBirth: bornYearsAgo(15) });
    const result = data<{ student: Detail; replayed: boolean; message: string }>(
      await send('POST', 'adminA1', '/', body),
      201,
    );
    const student = result.student;
    ids.s1 = student.id;
    ids.s1Email = body.email;
    expect(result.replayed).toBe(false);
    expect(result.message).toContain('email and SMS');
    expect(student.school.id).toBe(id('a1'));
    expect(student.status).toBe('PENDING_PAYMENT');
    expect(student.category).toMatchObject({ status: 'ASSIGNED', id: id('senior') });
    expect(student.consent).toBe('PENDING');
    expect(student.activation).toBe('PENDING');
    expect(student.activationDetails).toMatchObject({ email: 'SENT', sms: 'SENT', sendCount: 1 });
    expect(student.guardianEmail).toBe('parent@example.com');
    expect(student.registeredBySchool).toBe(true);
    expect(student.contactEditable).toBe(true);
    expect(student.allowedActions).toEqual(['EDIT', 'DEACTIVATE', 'RESEND_ACTIVATION']);

    // The activation link went by email and SMS; nothing secret is in the response or the row.
    const token = tokenSentTo(body.email);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      sms.outbox.some((message) => message.to === body.mobile && message.body.includes(token)),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toContain(token);
    const { rows } = await sql<{ token_hash: string; school_id: string; created_by: string }>`
      select i.token_hash, u.school_id, u.created_by from account_invitations i
      join users u on u.id = i.user_id where i.user_id = ${student.id}
    `.execute(database.db);
    expect(rows[0]?.token_hash).not.toBe(token);
    expect(rows[0]).toMatchObject({
      school_id: id('a1'),
      created_by: principals.get('adminA1')?.userId,
    });

    await new Promise((resolve) => setImmediate(resolve));
    const registered = auditEvents.find(
      (event) => event.action === 'school-students.student.registered',
    );
    expect(registered?.metadata).toMatchObject({ source: 'MANUAL', consentStatus: 'PENDING' });
    expect(auditEvents.some((event) => event.action === 'school-students.activation.sent')).toBe(
      true,
    );
  });

  it('marks consent as not required for adults and leaves unmatched categories for review', async () => {
    const adult = data<{ student: Detail }>(
      await send('POST', 'adminA1', '/', studentBody({ dateOfBirth: bornYearsAgo(19), grade: 12 })),
      201,
    ).student;
    expect(adult.consent).toBe('NOT_REQUIRED');
    expect(adult.category.status).toBe('ASSIGNED');

    const unmatched = data<{ student: Detail }>(
      await send('POST', 'adminA1', '/', studentBody({ dateOfBirth: bornYearsAgo(23), grade: 12 })),
      201,
    ).student;
    expect(unmatched.category).toMatchObject({
      status: 'PENDING_REVIEW',
      id: null,
      reviewReason: 'NO_MATCHING_CATEGORY',
    });
  });

  it('previews the system-calculated category without registering anyone', async () => {
    const preview = data<{ age: number; category: { id: string }; consentRequired: boolean }>(
      await get('adminA1', `/category-preview?dateOfBirth=${bornYearsAgo(10)}&grade=5`),
    );
    expect(preview).toMatchObject({
      age: 10,
      consentRequired: true,
      category: { id: id('junior') },
    });
    const tooOld = data<{ age: null; ageIssue: string }>(
      await get('adminA1', `/category-preview?dateOfBirth=${bornYearsAgo(40)}&grade=5`),
    );
    expect(tooOld.age).toBeNull();
    expect(tooOld.ageIssue).toContain('25 years old or younger');
  });

  it('replays a retried submission with the same request id instead of failing as a duplicate', async () => {
    const body = studentBody({ requestId: randomUUID() });
    const first = data<{ student: Detail }>(await send('POST', 'adminA1', '/', body), 201);
    const again = data<{ student: Detail; replayed: boolean }>(
      await send('POST', 'adminA1', '/', body),
      200,
    );
    expect(again.replayed).toBe(true);
    expect(again.student.id).toBe(first.student.id);
  });

  it('rejects duplicates and invalid details with field-level errors', async () => {
    const duplicate = await send(
      'POST',
      'adminA1',
      '/',
      studentBody({ email: id('s1Email').toUpperCase() }),
    );
    expect(duplicate.statusCode).toBe(409);
    expect(errorOf(duplicate).details?.map((detail) => detail.field)).toEqual(['body.email']);

    // Accounts are unique platform-wide: another school's student's mobile is taken too.
    const otherSchool = await get('adminA2', `/${id('a2Student')}`);
    const takenMobile = data<Detail>(otherSchool).mobile;
    const mobileClash = await send('POST', 'adminA1', '/', studentBody({ mobile: takenMobile }));
    expect(mobileClash.statusCode).toBe(409);
    expect(errorOf(mobileClash).details?.map((detail) => detail.field)).toEqual(['body.mobile']);

    const future = await send('POST', 'adminA1', '/', studentBody({ dateOfBirth: '2999-01-01' }));
    expect(future.statusCode).toBe(400);
    expect(errorOf(future).details?.[0]?.field).toBe('body.dateOfBirth');

    const invalid = await send(
      'POST',
      'adminA1',
      '/',
      studentBody({ grade: 15, gender: 'UNKNOWN', email: 'not-an-email', mobile: '12' }),
    );
    expect(invalid.statusCode).toBe(400);
    const fields = errorOf(invalid).details?.map((detail) => detail.field) ?? [];
    expect(fields).toEqual(
      expect.arrayContaining(['body.grade', 'body.gender', 'body.email', 'body.mobile']),
    );

    const missing = await send('POST', 'adminA1', '/', { name: 'Only a name' });
    expect(missing.statusCode).toBe(400);
  });

  // --- isolation ---------------------------------------------------------------------------------

  it('lists only the school’s own students and hides other schools’ students (404)', async () => {
    const page = data<{ items: Detail[]; page: { totalItems: number } }>(
      await get('adminA1', '/?pageSize=100'),
    );
    const listed = page.items.map((item) => item.id);
    expect(listed).toContain(id('s1'));
    expect(listed).not.toContain(id('a2Student'));
    expect(page.items.every((item) => item.registeredBySchool)).toBe(true);

    for (const path of [`/${id('a2Student')}`]) {
      expect((await get('adminA1', path)).statusCode).toBe(404);
      expect((await get('adminB1', `/${id('s1')}`)).statusCode).toBe(404);
    }
    const reasons = { reason: 'Not ours' };
    expect(
      (await send('PATCH', 'adminA1', `/${id('a2Student')}`, { name: 'Hijack', ...reasons }))
        .statusCode,
    ).toBe(404);
    expect(
      (await send('POST', 'adminA1', `/${id('a2Student')}/deactivate`, reasons)).statusCode,
    ).toBe(404);
    expect(
      (await send('POST', 'adminA1', `/${id('a2Student')}/activation/resend`)).statusCode,
    ).toBe(404);
    expect(data<Detail>(await get('adminA2', `/${id('a2Student')}`)).name).not.toBe('Hijack');
  });

  it('searches and filters by name, email, mobile, grade, category, status, activation and consent', async () => {
    const s1 = data<Detail>(await get('adminA1', `/${id('s1')}`));
    const search = async (query: string) =>
      data<{ items: Detail[] }>(await get('adminA1', `/?${query}`)).items.map((item) => item.id);
    expect(await search(`q=${encodeURIComponent(s1.name)}`)).toEqual([id('s1')]);
    expect(await search(`q=${encodeURIComponent(s1.email.toUpperCase())}`)).toEqual([id('s1')]);
    expect(await search(`q=${s1.mobile.slice(-6)}`)).toContain(id('s1'));
    expect(await search('grade=10')).toContain(id('s1'));
    expect(await search('grade=12')).not.toContain(id('s1'));
    expect(await search(`category=${id('senior')}`)).toContain(id('s1'));
    expect(await search('category=PENDING_REVIEW')).not.toContain(id('s1'));
    expect(await search('status=PENDING_PAYMENT')).toContain(id('s1'));
    expect(await search('activation=PENDING')).toContain(id('s1'));
    expect(await search('activation=COMPLETED')).not.toContain(id('s1'));
    expect(await search('consent=PENDING')).toContain(id('s1'));
    expect(await search('consent=NOT_REQUIRED')).not.toContain(id('s1'));
  });

  // --- editing ------------------------------------------------------------------------------------

  it('edits permitted details and recalculates the category when the date of birth changes', async () => {
    const result = data<{
      student: Detail;
      updatedFields: string[];
      categoryRecalculated: boolean;
      categoryChanged: boolean;
    }>(
      await send('PATCH', 'adminA1', `/${id('s1')}`, {
        name: 'Rahul S. Sharma',
        dateOfBirth: bornYearsAgo(11),
        reason: 'Birth certificate checked',
      }),
    );
    expect(result.updatedFields).toEqual(expect.arrayContaining(['name', 'dateOfBirth']));
    expect(result.categoryRecalculated).toBe(true);
    expect(result.categoryChanged).toBe(true);
    expect(result.student.category.id).toBe(id('junior'));
    expect(result.student.name).toBe('Rahul S. Sharma');

    const unchanged = await send('PATCH', 'adminA1', `/${id('s1')}`, {
      name: 'Rahul S. Sharma',
      reason: 'No change',
    });
    expect(unchanged.statusCode).toBe(400);
    const noReason = await send('PATCH', 'adminA1', `/${id('s1')}`, { name: 'X Y' });
    expect(noReason.statusCode).toBe(400);
    // Consent can never be set by an administrator.
    const consent = await send('PATCH', 'adminA1', `/${id('s1')}`, {
      consentStatus: 'GIVEN',
      reason: 'Paper form',
    });
    expect(consent.statusCode).toBe(400);

    await new Promise((resolve) => setImmediate(resolve));
    expect(auditEvents.some((event) => event.action === 'school-students.category.changed')).toBe(
      true,
    );
    const updated = auditEvents.find((event) => event.action === 'school-students.student.updated');
    expect(updated?.metadata.changed).toEqual(expect.arrayContaining(['name', 'dateOfBirth']));
  });

  it('corrects the email before activation and sends a new link (the old one stops working)', async () => {
    const oldToken = tokenSentTo(id('s1Email'));
    const newEmail = `corrected.${run}@example.com`;
    const result = data<{ activationResent: boolean; student: Detail }>(
      await send('PATCH', 'adminA1', `/${id('s1')}`, { email: newEmail, reason: 'Typo in email' }),
    );
    expect(result.activationResent).toBe(true);
    expect(result.student.email).toBe(newEmail);
    const newToken = tokenSentTo(newEmail);
    expect(newToken).not.toBe(oldToken);

    const oldAccept = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/invitations/accept',
      headers: { origin: ALLOWED_ORIGIN },
      payload: {
        token: oldToken,
        newPassword: 'a long enough password 1',
        confirmPassword: 'a long enough password 1',
      },
    });
    expect(oldAccept.statusCode).toBe(400);
    expect(errorOf(oldAccept).code).toBe('INVITATION_INVALID');
    ids.s1Token = newToken;
  });

  it('activates once with the link, after which contacts are locked and resend is refused', async () => {
    const accept = (token: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/invitations/accept',
        headers: { origin: ALLOWED_ORIGIN },
        payload: {
          token,
          newPassword: 'a long enough password 1',
          confirmPassword: 'a long enough password 1',
        },
      });
    expect((await accept(id('s1Token'))).statusCode).toBe(200);
    expect((await accept(id('s1Token'))).statusCode).toBe(400);

    const student = data<Detail>(await get('adminA1', `/${id('s1')}`));
    expect(student.activation).toBe('COMPLETED');
    expect(student.contactEditable).toBe(false);
    expect(student.allowedActions).not.toContain('RESEND_ACTIVATION');

    const locked = await send('PATCH', 'adminA1', `/${id('s1')}`, {
      mobile: nextMobile(),
      reason: 'Change',
    });
    expect(locked.statusCode).toBe(409);
    expect(errorOf(locked).code).toBe('STUDENT_CONTACT_LOCKED');
    const resend = await send('POST', 'adminA1', `/${id('s1')}/activation/resend`);
    expect(resend.statusCode).toBe(409);
    expect(errorOf(resend).code).toBe('ACTIVATION_ALREADY_COMPLETED');
  });

  it('resends activation after the cooldown and refuses it during the cooldown', async () => {
    const student = data<{ student: Detail }>(
      await send('POST', 'adminA1', '/', studentBody()),
      201,
    ).student;
    const tooSoon = await send('POST', 'adminA1', `/${student.id}/activation/resend`);
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.headers['retry-after']).toBeDefined();

    await sql`update school_student_registrations
      set activation_last_sent_at = now() - interval '2 minutes' where student_id = ${student.id}`.execute(
      database.db,
    );
    const resent = data<Detail>(await send('POST', 'adminA1', `/${student.id}/activation/resend`));
    expect(resent.activationDetails.sendCount).toBe(2);
  });

  it('records delivery failures per channel without undoing the registration', async () => {
    const original = sms.send.bind(sms);
    sms.send = () => Promise.reject(new Error('gateway down'));
    try {
      const result = data<{ student: Detail; message: string }>(
        await send('POST', 'adminA1', '/', studentBody()),
        201,
      );
      expect(result.student.activationDetails).toMatchObject({ email: 'SENT', sms: 'FAILED' });
      expect(result.message).toContain('by email');
    } finally {
      sms.send = original;
    }
  });

  // --- deactivation -------------------------------------------------------------------------------

  it('deactivates and reactivates with a reason, keeping the student’s history', async () => {
    await sql`insert into payments
        (organization_id, school_id, student_id, purpose, amount, currency, status, provider,
         idempotency_key, paid_at)
      values (${orgA}, ${id('a1')}, ${id('s1')}, 'REGISTRATION_FEE', 500, 'INR', 'SUCCEEDED', 'MOCK',
        ${randomUUID()}, now())`.execute(database.db);
    const noReason = await send('POST', 'adminA1', `/${id('s1')}/deactivate`, {});
    expect(noReason.statusCode).toBe(400);

    const deactivated = data<{ student: Detail; changed: boolean }>(
      await send('POST', 'adminA1', `/${id('s1')}/deactivate`, { reason: 'Left the school' }),
    );
    expect(deactivated.changed).toBe(true);
    expect(deactivated.student.status).toBe('DEACTIVATED');
    expect(deactivated.student.deactivation?.reason).toBe('Left the school');
    expect(deactivated.student.allowedActions).toEqual(['EDIT', 'REACTIVATE']);
    const again = data<{ changed: boolean }>(
      await send('POST', 'adminA1', `/${id('s1')}/deactivate`, { reason: 'Again' }),
    );
    expect(again.changed).toBe(false);

    const { rows } = await sql<{ count: string }>`
      select count(*) as count from payments where student_id = ${id('s1')}`.execute(database.db);
    expect(rows[0]?.count).toBe('1');

    const reactivated = data<{ student: Detail; changed: boolean }>(
      await send('POST', 'adminA1', `/${id('s1')}/reactivate`, { reason: 'Came back' }),
    );
    expect(reactivated.student.status).toBe('PENDING_PAYMENT');
    await new Promise((resolve) => setImmediate(resolve));
    for (const action of [
      'school-students.student.deactivated',
      'school-students.student.reactivated',
    ]) {
      expect(
        auditEvents.some((event) => event.action === action),
        action,
      ).toBe(true);
    }
  });

  // --- guardian consent ---------------------------------------------------------------------------

  it('lets only the student record guardian consent at first sign-in', async () => {
    principals.set('studentS1', studentPrincipal(id('s1'), id('a1')));
    const consentUrl = '/api/v1/student/guardian-consent';
    const before = await app.inject({
      method: 'GET',
      url: consentUrl,
      headers: headers('studentS1'),
    });
    const status = data<{ status: string; version: string; statement: string }>(before);
    expect(status.status).toBe('PENDING');

    // School Admins cannot reach it.
    const byAdmin = await send('POST', 'adminA1', consentUrl, {
      guardianName: 'Parent Name',
      guardianRelationship: 'MOTHER',
      accepted: true,
      version: status.version,
    });
    expect(byAdmin.statusCode).toBe(403);

    const notAccepted = await send('POST', 'studentS1', consentUrl, {
      guardianName: 'Parent Name',
      guardianRelationship: 'MOTHER',
      accepted: false,
      version: status.version,
    });
    expect(notAccepted.statusCode).toBe(400);
    const oldVersion = await send('POST', 'studentS1', consentUrl, {
      guardianName: 'Parent Name',
      guardianRelationship: 'MOTHER',
      accepted: true,
      version: 'old',
    });
    expect(oldVersion.statusCode).toBe(400);

    const given = data<{ status: string; guardianName: string }>(
      await send('POST', 'studentS1', consentUrl, {
        guardianName: 'Parent Name',
        guardianRelationship: 'MOTHER',
        accepted: true,
        version: status.version,
      }),
    );
    expect(given).toMatchObject({ status: 'GIVEN', guardianName: 'Parent Name' });

    const detail = data<Detail>(await get('adminA1', `/${id('s1')}`));
    expect(detail.consent).toBe('GIVEN');
    expect(detail.consentDetails.guardianName).toBe('Parent Name');

    // A self-registered student has nothing to complete.
    principals.set('selfRegistered', await createUser(ROLES.STUDENT, orgA, null));
    const none = data<{ status: string }>(
      await app.inject({ method: 'GET', url: consentUrl, headers: headers('selfRegistered') }),
    );
    expect(none.status).toBe('NOT_APPLICABLE');
    await new Promise((resolve) => setImmediate(resolve));
    expect(auditEvents.some((event) => event.action === 'school-students.consent.given')).toBe(
      true,
    );
  });
});
