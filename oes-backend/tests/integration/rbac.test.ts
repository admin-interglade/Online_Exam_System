import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import type { TenantRef } from '../../src/common/security/tenant.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { requireAccess } from '../../src/middleware/auth.js';
import {
  PERMISSION_MATRIX,
  permissionsForRole,
  requireScope,
} from '../../src/modules/auth/index.js';
import { DbTenantSettingsProvider } from '../../src/modules/system-settings/index.js';
import { AuditService } from '../../src/observability/audit/audit-service.js';
import { DatabaseAuditSink } from '../../src/observability/audit/database-audit-sink.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Role-based access control, data scope (organization / school / own records), system settings
 * and the durable audit trail (OES-1) against a real PostgreSQL database. Set TEST_DATABASE_URL
 * to enable. Callers are selected with the `x-test-user` header, which a test-only session
 * resolver maps to principals built exactly like the real resolver builds them.
 */
const url = process.env.TEST_DATABASE_URL;
const SETTINGS = '/api/v1/system-settings';

describe.skipIf(!url)('RBAC, data scope, settings and audit (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let schoolA1: string;
  let schoolA2: string;
  let schoolB1: string;
  let studentA1: string;
  let studentA2: string;
  let studentB1: string;
  let sequence = 0;

  async function createSchool(organizationId: string, name: string) {
    const row = await database.db
      .insertInto('schools')
      .values({ organization_id: organizationId, name: `${name} ${run}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createUser(role: Role, organizationId: string, schoolId: string | null) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `rbac.${run}.${n}@example.com`,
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
    if (role === ROLES.STUDENT) {
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: organizationId,
          school_id: schoolId,
          school_name_other: null,
          full_name: `Student ${n}`,
          date_of_birth: '2012-05-01',
          age_at_registration: 14,
          grade: 8,
          gender: 'PREFER_NOT_TO_SAY',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: null,
          category_status: 'PENDING_REVIEW',
          category_review_reason: 'NO_MATCHING_CATEGORY',
        })
        .execute();
    }
    const tenant: TenantRef | null =
      role === ROLES.STUDENT
        ? null
        : role === ROLES.SCHOOL_ADMIN
          ? { organizationId, schoolId }
          : { organizationId, schoolId: null };
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant,
      expiresAt: new Date(Date.now() + 3_600_000),
    } satisfies Principal;
  }

  const as = (who: string | null) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
  });
  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({ method, url: path, headers: as(who), payload });
  const code = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    schoolA1 = await createSchool(orgA, 'School A1');
    schoolA2 = await createSchool(orgA, 'School A2');
    schoolB1 = await createSchool(orgB, 'School B1');

    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA, null));
    principals.set('orgAdminB', await createUser(ROLES.ORGANIZATION_ADMIN, orgB, null));
    principals.set('portalAdminA', await createUser(ROLES.PORTAL_ADMIN, orgA, null));
    principals.set('schoolAdminA1', await createUser(ROLES.SCHOOL_ADMIN, orgA, schoolA1));
    const s1 = await createUser(ROLES.STUDENT, orgA, schoolA1);
    const s2 = await createUser(ROLES.STUDENT, orgA, schoolA2);
    const s3 = await createUser(ROLES.STUDENT, orgB, schoolB1);
    principals.set('studentA1', s1);
    principals.set('studentA2', s2);
    principals.set('studentB1', s3);
    studentA1 = s1.userId;
    studentA2 = s2.userId;
    studentB1 = s3.userId;

    const built = await buildTestApp({
      env,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
      routes: (target) => {
        target.api.get(
          '/probe/schools/:schoolId',
          {
            preHandler: [
              requireAccess({ allPermissions: ['schools:read'] }),
              requireScope({ schoolId: { in: 'params', name: 'schoolId' } }),
            ],
          },
          async () => ({ ok: true }),
        );
        target.api.get(
          '/probe/students/:studentId/results',
          {
            preHandler: [
              requireAccess({ allPermissions: ['results:read'] }),
              requireScope({ studentId: { in: 'params', name: 'studentId' } }),
            ],
          },
          async () => ({ ok: true }),
        );
        target.api.delete(
          '/probe/exams/:id',
          { preHandler: requireAccess({ allPermissions: ['exams:manage'] }) },
          async () => ({ ok: true }),
        );
      },
    });
    app = built.app;
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('stores exactly the documented permission matrix in role_permissions', async () => {
    const rows = await database.db
      .selectFrom('role_permissions' as never)
      .select(['role_code' as never, 'permission_code' as never])
      .execute();
    const stored = (rows as { role_code: string; permission_code: string }[])
      .map((row) => `${row.role_code} ${row.permission_code}`)
      .sort();
    const expected = PERMISSION_MATRIX.flatMap((entry) =>
      entry.roles.map((role) => `${role} ${entry.code}`),
    ).sort();
    expect(stored).toEqual(expected);
  });

  it('answers 401 to a Visitor and 403 (audited) to a role without the permission', async () => {
    expect((await call(null, 'DELETE', `/probe/exams/${randomUUID()}`)).statusCode).toBe(401);

    const before = auditEvents.length;
    const denied = await call('schoolAdminA1', 'DELETE', `/probe/exams/${randomUUID()}`);
    expect(denied.statusCode).toBe(403);
    expect(code(denied)).toBe('FORBIDDEN');
    expect(denied.body).not.toContain('exams:manage');
    await new Promise((resolve) => setImmediate(resolve));
    const event = auditEvents.slice(before).find((item) => item.action === 'auth.access.denied');
    expect(event).toMatchObject({
      outcome: 'denied',
      metadata: {
        reason: 'missing-permission exams:manage',
        roles: ['SCHOOL_ADMIN'],
        method: 'DELETE',
        api: '/probe/exams/:id',
      },
    });

    expect((await call('portalAdminA', 'DELETE', `/probe/exams/${randomUUID()}`)).statusCode).toBe(
      200,
    );
  });

  it('confines a School Admin to their own school and its students', async () => {
    expect((await call('schoolAdminA1', 'GET', `/probe/schools/${schoolA1}`)).statusCode).toBe(200);
    expect((await call('schoolAdminA1', 'GET', `/probe/schools/${schoolA2}`)).statusCode).toBe(403);
    expect((await call('schoolAdminA1', 'GET', `/probe/schools/${schoolB1}`)).statusCode).toBe(403);
    const results = (id: string) => `/probe/students/${id}/results`;
    expect((await call('schoolAdminA1', 'GET', results(studentA1))).statusCode).toBe(200);
    expect((await call('schoolAdminA1', 'GET', results(studentA2))).statusCode).toBe(403);
    expect((await call('schoolAdminA1', 'GET', results(studentB1))).statusCode).toBe(403);
  });

  it('lets a Student reach only their own records', async () => {
    const results = (id: string) => `/probe/students/${id}/results`;
    expect((await call('studentA1', 'GET', results(studentA1))).statusCode).toBe(200);
    expect((await call('studentA1', 'GET', results(studentA2))).statusCode).toBe(403);
    expect((await call('studentA1', 'GET', results(randomUUID()))).statusCode).toBe(403);
    // Students hold no `schools:read`.
    expect((await call('studentA1', 'GET', `/probe/schools/${schoolA1}`)).statusCode).toBe(403);
  });

  it('confines organization-level admins to their organization (unknown ids look the same)', async () => {
    expect((await call('portalAdminA', 'GET', `/probe/schools/${schoolA2}`)).statusCode).toBe(200);
    expect((await call('portalAdminA', 'GET', `/probe/schools/${schoolB1}`)).statusCode).toBe(403);
    expect((await call('portalAdminA', 'GET', `/probe/schools/${randomUUID()}`)).statusCode).toBe(
      403,
    );
    const results = (id: string) => `/probe/students/${id}/results`;
    expect((await call('orgAdminA', 'GET', results(studentA2))).statusCode).toBe(200);
    expect((await call('orgAdminA', 'GET', results(studentB1))).statusCode).toBe(403);
  });

  describe('system settings API', () => {
    it('lets an Organization Admin create, list, change and delete settings, with audit', async () => {
      const key = `test.org-${run}`;
      const created = await call('orgAdminA', 'POST', SETTINGS, {
        scope: 'ORGANIZATION',
        key,
        value: { enabled: true, limit: 3 },
        description: 'Test setting',
      });
      expect(created.statusCode).toBe(201);
      const setting = created.json<{ data: { id: string; editable: boolean } }>().data;
      expect(setting.editable).toBe(true);

      const duplicate = await call('orgAdminA', 'POST', SETTINGS, {
        scope: 'ORGANIZATION',
        key,
        value: 1,
      });
      expect(duplicate.statusCode).toBe(409);

      const listed = await call('orgAdminA', 'GET', `${SETTINGS}?key=${key}`);
      expect(listed.json<{ data: unknown[] }>().data).toHaveLength(1);
      // Another organization never sees it.
      expect((await call('orgAdminB', 'GET', `${SETTINGS}/${setting.id}`)).statusCode).toBe(404);

      const patched = await call('orgAdminA', 'PATCH', `${SETTINGS}/${setting.id}`, {
        value: [1, 2, 3],
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json<{ data: { value: unknown } }>().data.value).toEqual([1, 2, 3]);

      expect((await call('orgAdminA', 'DELETE', `${SETTINGS}/${setting.id}`)).statusCode).toBe(204);
      expect((await call('orgAdminA', 'GET', `${SETTINGS}/${setting.id}`)).statusCode).toBe(404);

      const actions = auditEvents.map((event) => event.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'system-settings.setting.created',
          'system-settings.setting.updated',
          'system-settings.setting.deleted',
        ]),
      );
      const updated = auditEvents.find(
        (event) => event.action === 'system-settings.setting.updated',
      );
      expect(JSON.stringify(updated)).not.toContain('[1,2,3]');
    });

    it('validates scope, school ownership and input', async () => {
      const bad = await call('orgAdminA', 'POST', SETTINGS, {
        scope: 'SCHOOL',
        key: 'a.b',
        value: 1,
      });
      expect(bad.statusCode).toBe(400);
      const otherOrgSchool = await call('orgAdminA', 'POST', SETTINGS, {
        scope: 'SCHOOL',
        schoolId: schoolB1,
        key: `test.school-${run}`,
        value: 1,
      });
      expect(otherOrgSchool.statusCode).toBe(404);
      const badKey = await call('orgAdminA', 'POST', SETTINGS, {
        scope: 'ORGANIZATION',
        key: 'NoDots',
        value: 1,
      });
      expect(badKey.statusCode).toBe(400);
      const injected = await call('orgAdminA', 'POST', SETTINGS, {
        scope: 'ORGANIZATION',
        key: `test.inject-${run}`,
        value: 1,
        organizationId: orgB,
      });
      expect(injected.statusCode).toBe(400);
    });

    it('refuses every other role and keeps GLOBAL settings read-only', async () => {
      for (const who of ['portalAdminA', 'schoolAdminA1', 'studentA1']) {
        expect((await call(who, 'GET', SETTINGS)).statusCode).toBe(403);
        expect(
          (await call(who, 'POST', SETTINGS, { scope: 'ORGANIZATION', key: 'x.y', value: 1 }))
            .statusCode,
        ).toBe(403);
      }
      expect((await call(null, 'GET', SETTINGS)).statusCode).toBe(401);

      const global = await database.db
        .insertInto('system_settings')
        .values({
          scope: 'GLOBAL',
          key: `test.global-${run}`,
          value: '"g"',
          organization_id: null,
          school_id: null,
          description: null,
          created_by: null,
          updated_by: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const response = await call('orgAdminA', 'PATCH', `${SETTINGS}/${global.id}`, { value: 'x' });
      expect(response.statusCode).toBe(403);
      await database.db.deleteFrom('system_settings').where('id', '=', global.id).execute();
    });
  });

  it('resolves the most specific setting: school, then organization, then GLOBAL', async () => {
    const key = `test.precedence-${run}`;
    const insert = (values: {
      scope: 'GLOBAL' | 'ORGANIZATION' | 'SCHOOL';
      organization_id: string | null;
      school_id: string | null;
      value: string;
    }) =>
      database.db
        .insertInto('system_settings')
        .values({ ...values, key, description: null, created_by: null, updated_by: null })
        .execute();
    await insert({ scope: 'GLOBAL', organization_id: null, school_id: null, value: '"global"' });
    await insert({ scope: 'ORGANIZATION', organization_id: orgA, school_id: null, value: '"org"' });
    await insert({
      scope: 'SCHOOL',
      organization_id: orgA,
      school_id: schoolA1,
      value: '"school"',
    });

    const provider = new DbTenantSettingsProvider({
      db: database.db,
      logger: pino({ level: 'silent' }),
    });
    const { z } = await import('zod');
    expect(await provider.get({ organizationId: orgA, schoolId: schoolA1 }, key, z.string())).toBe(
      'school',
    );
    expect(await provider.get({ organizationId: orgA, schoolId: schoolA2 }, key, z.string())).toBe(
      'org',
    );
    expect(await provider.get({ organizationId: orgB }, key, z.string())).toBe('global');
    // A stored value that fails the caller's schema falls back to the default.
    expect(await provider.get({ organizationId: orgA }, key, z.number())).toBeUndefined();
    await database.db.deleteFrom('system_settings').where('key', '=', key).execute();
  });

  it('writes audit events to an append-only table', async () => {
    const audit = new AuditService(new DatabaseAuditSink(database.db));
    const event = await audit.record({
      action: 'tests.audit.recorded',
      outcome: 'success',
      resource: { type: 'test', id: run },
      tenant: { organizationId: orgA },
      metadata: { password: 'never stored', note: 'kept' },
    });
    const row = await database.db
      .selectFrom('audit_events')
      .selectAll()
      .where('id', '=', event.id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ action: 'tests.audit.recorded', organization_id: orgA });
    expect(JSON.stringify(row.metadata)).not.toContain('never stored');

    await expect(
      sql`update audit_events set action = 'tampered' where id = ${event.id}`.execute(database.db),
    ).rejects.toThrow(/append-only/);
    await expect(
      sql`delete from audit_events where id = ${event.id}`.execute(database.db),
    ).rejects.toThrow(/append-only/);
  });
});
