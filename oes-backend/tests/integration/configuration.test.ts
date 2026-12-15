import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import { ScryptPasswordHasher } from '../../src/common/security/password.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { DbSessionResolver, permissionsForRole } from '../../src/modules/auth/index.js';
import { resolveOtpPolicy } from '../../src/modules/auth/otp-policy.js';
import { DbTenantSettingsProvider } from '../../src/modules/system-settings/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Configuration service (ADR 0011) against a real PostgreSQL database. Set TEST_DATABASE_URL
 * to enable. Admins are injected; the lockout check signs in for real.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin/settings';
const PASSWORD = 'Harbor-Lantern-Quill-73';

interface Envelope<T> {
  data: T;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}
interface Setting {
  key: string;
  category: string;
  value: number | boolean | string;
  isDefault: boolean;
  defaultValue: number | boolean | string;
  min: number | null;
  max: number | null;
  unit: string | null;
  editable: boolean;
  inEffect: boolean;
  updatedBy: { name: string | null } | null;
}
interface Configuration {
  categories: { category: string }[];
  settings: Setting[];
}
interface HistoryPage {
  items: {
    key: string;
    previousValue: unknown;
    newValue: unknown;
    outcome: string;
    failureReason: string | null;
    administrator: { id: string | null; name: string | null };
  }[];
  page: { totalItems: number };
  administrators: { id: string }[];
}

describe.skipIf(!url)('Configuration API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let env: Record<string, string>;

  async function createUser(
    role: Role,
    organizationId: string,
    options: { password?: string } = {},
  ) {
    sequence += 1;
    const email = `cfg.${run}.${String(sequence)}@example.com`;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email,
        mobile: `+914${run}${String(sequence).padStart(4, '0')}`,
        display_name: `${role} ${String(sequence)}`,
        password_hash: options.password
          ? await new ScryptPasswordHasher({ logN: 10 }).hash(options.password)
          : 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    return {
      email,
      principal: {
        userId: user.id,
        sessionId: randomUUID(),
        roles: [role],
        permissions: permissionsForRole(role),
        tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
        expiresAt: new Date(Date.now() + 3_600_000),
      } satisfies Principal,
    };
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path.startsWith('/api') ? path : `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const setting = (configuration: Configuration, key: string) =>
    configuration.settings.find((item) => item.key === key);
  const save = (
    who: string,
    settings: { key: string; value: unknown }[],
    acknowledgeSensitive = true,
  ) => call(who, 'PUT', '/', { settings, acknowledgeSensitive });

  beforeAll(async () => {
    env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      PUBLIC_SITE_ORGANIZATION_ID: orgA,
      AUTH_OTP_TTL_SECONDS: '600',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    principals.set('portal', (await createUser(ROLES.PORTAL_ADMIN, orgA)).principal);
    principals.set('orgAdmin', (await createUser(ROLES.ORGANIZATION_ADMIN, orgA)).principal);
    principals.set('portalB', (await createUser(ROLES.PORTAL_ADMIN, orgB)).principal);
    principals.set('student', (await createUser(ROLES.STUDENT, orgA)).principal);

    const config = testConfig(env);
    const real = new DbSessionResolver({ db: database.db, config });
    const built = await buildTestApp({
      env,
      dbSettings: true,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          if (typeof who === 'string') return Promise.resolve(principals.get(who) ?? null);
          return real.resolve(request);
        },
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('is for Portal and Organization Admins only', async () => {
    expect((await call(null, 'GET', '/')).statusCode).toBe(401);
    expect((await call('student', 'GET', '/')).statusCode).toBe(403);
    expect((await call('orgAdmin', 'GET', '/')).statusCode).toBe(200);
  });

  it('lists every setting with metadata, defaults from the environment, grouped by category', async () => {
    const configuration = data<Configuration>(await call('portal', 'GET', '/'));
    expect(configuration.categories.map((item) => item.category)).toEqual([
      'REGISTRATION',
      'PRACTICE',
      'QUESTIONS',
      'AUTHENTICATION',
      'REATTEMPT',
      'PROCTORING',
      'NOTIFICATIONS',
      'MAINTENANCE',
    ]);
    expect(setting(configuration, 'auth.otp-validity-seconds')).toMatchObject({
      value: 600,
      isDefault: true,
      defaultValue: 600,
      min: 60,
      max: 3600,
      unit: 'seconds',
      inEffect: true,
    });
    expect(setting(configuration, 'practice.daily-limit')).toMatchObject({ inEffect: true });
    expect(
      setting(configuration, 'notifications.template.password-reset-link.enabled'),
    ).toMatchObject({
      editable: false,
    });
  });

  it('applies a grouped update atomically, returns the saved values, and records the history', async () => {
    const result = data<{
      updatedCount: number;
      changeSetId: string;
      configuration: Configuration;
    }>(
      await save('portal', [
        { key: 'practice.daily-limit', value: 20 },
        { key: 'auth.otp-validity-seconds', value: 300 },
        { key: 'reattempts.eligibility', value: 'NOT_DISQUALIFIED' },
      ]),
    );
    expect(result.updatedCount).toBe(3);
    expect(setting(result.configuration, 'practice.daily-limit')).toMatchObject({
      value: 20,
      isDefault: false,
    });
    expect(setting(result.configuration, 'auth.otp-validity-seconds')?.updatedBy?.name).toMatch(
      /PORTAL_ADMIN/,
    );

    // One bad value: nothing of the request is saved, and the attempt is recorded.
    const rejected = await save('portal', [
      { key: 'practice.daily-limit', value: 25 },
      { key: 'proctoring.snapshot-interval-seconds', value: 5 },
    ]);
    expect(rejected.statusCode).toBe(400);
    expect(errorOf(rejected).details).toEqual([
      {
        field: 'body.settings.proctoring.snapshot-interval-seconds',
        issue: 'Value must be between 15 and 600.',
      },
    ]);
    const after = data<Configuration>(await call('portal', 'GET', '/'));
    expect(setting(after, 'practice.daily-limit')?.value).toBe(20);

    const history = data<HistoryPage>(
      await call('portal', 'GET', '/history?key=practice.daily-limit'),
    );
    expect(history.items[0]).toMatchObject({
      outcome: 'SUCCESS',
      previousValue: null,
      newValue: 20,
    });
    const failures = data<HistoryPage>(await call('portal', 'GET', '/history?outcome=FAILURE'));
    expect(failures.items[0]).toMatchObject({
      key: 'proctoring.snapshot-interval-seconds',
      newValue: 5,
      failureReason: 'Value must be between 15 and 600.',
    });
    expect(failures.administrators.map((admin) => admin.id)).toContain(
      principals.get('portal')?.userId,
    );

    // The OTP code lifetime used at registration is the saved one.
    const otp = await resolveOtpPolicy(
      testConfig(env).auth.otp,
      new DbTenantSettingsProvider({ db: database.db, logger: pino({ level: 'silent' }) }),
      orgA,
    );
    expect(otp.ttlSeconds).toBe(300);

    // Another organization is untouched.
    const other = data<Configuration>(await call('portalB', 'GET', '/'));
    expect(setting(other, 'practice.daily-limit')).toMatchObject({ value: 10, isDefault: true });
  });

  it('rejects rule violations, locked templates and unconfirmed sensitive changes', async () => {
    const window = await save('portal', [
      { key: 'auth.lockout.duration-minutes', value: 60 },
      { key: 'auth.lockout.reset-window-minutes', value: 30 },
    ]);
    expect(errorOf(window).details?.map((detail) => detail.field)).toEqual([
      'body.settings.auth.lockout.reset-window-minutes',
      'body.settings.auth.lockout.duration-minutes',
    ]);
    const thresholds = await save('portal', [
      { key: 'proctoring.disqualification-threshold', value: 3 },
    ]);
    expect(errorOf(thresholds).details?.[0]?.issue).toMatch(/higher than the warning/);
    const locked = await save('portal', [
      { key: 'notifications.template.password-reset-link.enabled', value: false },
    ]);
    expect(errorOf(locked).details?.[0]?.issue).toMatch(/account recovery/);
    const unconfirmed = await save('portal', [{ key: 'reattempts.enabled', value: true }], false);
    expect(errorOf(unconfirmed).details?.[0]?.issue).toMatch(/Confirm the change/);
    const unknown = await save('portal', [{ key: 'something.else', value: 1 }]);
    expect(errorOf(unknown).details?.[0]?.issue).toBe('Unknown setting.');

    const validation = data<{ valid: boolean; sensitiveKeys: string[] }>(
      await call('portal', 'POST', '/validate', {
        settings: [{ key: 'reattempts.enabled', value: true }],
      }),
    );
    expect(validation).toEqual({ valid: true, errors: [], sensitiveKeys: ['reattempts.enabled'] });
    // Not saved by validating.
    expect(
      setting(data<Configuration>(await call('portal', 'GET', '/')), 'reattempts.enabled')?.value,
    ).toBe(false);
  });

  it('controls the maintenance banner, plain text only, and serves it publicly', async () => {
    const noMessage = await save('portal', [{ key: 'maintenance.banner-enabled', value: true }]);
    expect(errorOf(noMessage).details?.[0]?.issue).toMatch(/Write a banner message/);
    expect(
      errorOf(await save('portal', [{ key: 'maintenance.banner-message', value: '<b>Down</b>' }]))
        .details?.[0]?.issue,
    ).toMatch(/plain text/);
    data(
      await save('portal', [
        { key: 'maintenance.banner-message', value: '  Maintenance tonight\n10 pm–11 pm \u0007 ' },
        { key: 'maintenance.banner-enabled', value: true },
      ]),
    );
    const banner = data<{ enabled: boolean; message: string }>(
      await call(null, 'GET', '/api/v1/maintenance/banner'),
    );
    expect(banner).toEqual({ enabled: true, message: 'Maintenance tonight 10 pm–11 pm' });
    data(await save('portal', [{ key: 'maintenance.banner-enabled', value: null }]));
    expect(
      data<{ enabled: boolean }>(await call(null, 'GET', '/api/v1/maintenance/banner')).enabled,
    ).toBe(false);
  });

  it('applies new lockout limits at the next sign-in', async () => {
    const victim = await createUser(ROLES.PORTAL_ADMIN, orgA, { password: PASSWORD });
    data(
      await save('portal', [
        { key: 'auth.lockout.max-attempts', value: 3 },
        { key: 'auth.lockout.duration-minutes', value: 30 },
        { key: 'auth.lockout.reset-window-minutes', value: 30 },
      ]),
    );
    const attempt = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { origin: ALLOWED_ORIGIN },
        payload: { identifier: victim.email, password: 'wrong-password-value' },
      });
    expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(401);
    const third = await attempt();
    expect(errorOf(third).code).toBe('ACCOUNT_LOCKED');
  });

  it('keeps managed keys out of the raw settings API and the history append-only', async () => {
    const raw = await call('orgAdmin', 'POST', '/api/v1/system-settings', {
      scope: 'ORGANIZATION',
      key: 'practice.daily-limit',
      value: 50,
    });
    expect(raw.statusCode).toBe(409);
    await expect(
      sql`update setting_changes set new_value = '1'`.execute(database.db),
    ).rejects.toThrow(/append-only/);
    const filtered = data<HistoryPage>(
      await call(
        'portal',
        'GET',
        `/history?administratorId=${principals.get('orgAdmin')?.userId ?? ''}`,
      ),
    );
    expect(filtered.page.totalItems).toBe(0);
    const today = new Date().toISOString().slice(0, 10);
    expect(
      data<HistoryPage>(
        await call('portal', 'GET', `/history?from=${today}&to=${today}&pageSize=1`),
      ).items,
    ).toHaveLength(1);
  });
});
