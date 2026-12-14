import * as Sentry from '@sentry/node';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { AppError } from '../../src/common/errors/app-error.js';
import { ok } from '../../src/common/http/response.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { setErrorTracker } from '../../src/error-tracking/error-tracker.js';
import { ProviderError } from '../../src/integrations/errors.js';
import { requireAuth } from '../../src/middleware/auth.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { createLogger } from '../../src/observability/logger.js';
import { instrumentProvider } from '../../src/observability/provider-instrumentation.js';
import { type FakeSentry, fakeSentry } from '../helpers/fake-sentry.js';
import { ALLOWED_ORIGIN, buildTestApp, type TestApp, testConfig } from '../helpers/test-app.js';

/**
 * Error tracking through the real Express pipeline (docs/error-tracking-api.md): what is reported,
 * what is not, the safe response, the ids that link the report to the logs, and the guarantee that
 * a dead tracker never breaks a request. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
type Line = Record<string, unknown>;

describe.skipIf(!url)('error tracking (PostgreSQL)', { timeout: 60_000 }, () => {
  const lines: Line[] = [];
  let database: DatabaseHandle;
  let app: TestApp;
  let sentry: FakeSentry;
  const student: Principal = {
    userId: 'usr_student1',
    sessionId: 'sess-1',
    roles: [ROLES.STUDENT],
    permissions: permissionsForRole(ROLES.STUDENT),
    tenant: null,
    expiresAt: new Date(Date.now() + 3_600_000),
  };

  const call = (path: string, headers: Record<string, string> = {}, who = false) =>
    app.inject({
      method: 'GET',
      url: path,
      headers: {
        origin: ALLOWED_ORIGIN,
        ...(who ? { 'x-test-user': student.userId } : {}),
        ...headers,
      },
    });

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0', LOG_LEVEL: 'debug' };
    const config = testConfig(env);
    const logger = createLogger(config, {
      write(chunk: string) {
        lines.push(JSON.parse(chunk) as Line);
      },
    });
    database = createDatabase(config, pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    const failingGateway = instrumentProvider('razorpay-gateway', {
      createOrder: () => Promise.reject(new ProviderError('razorpay-gateway', 'upstream')),
    });
    const built = await buildTestApp({
      env,
      logger: () => logger,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(who === student.userId ? student : null);
        },
      },
      routes: (api) => {
        api.api.get('/probe/boom', { preHandler: requireAuth }, () => {
          throw new Error('database exploded for Bearer abcdefgh12345678 attempt 4815162342');
        });
        api.api.get('/probe/refused', { preHandler: requireAuth }, () => {
          throw new AppError('FORBIDDEN');
        });
        api.api.get('/probe/invalid', () => {
          throw new AppError('VALIDATION_FAILED');
        });
        api.api.get('/probe/missing', () => {
          throw new AppError('NOT_FOUND');
        });
        api.api.get('/probe/payment', async () => {
          await failingGateway.createOrder();
          return ok({});
        });
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    setErrorTracker(undefined);
    await Sentry.close(500);
    await app.close();
    await database.close();
  });

  beforeEach(() => {
    lines.length = 0;
    sentry = fakeSentry();
    setErrorTracker(sentry.tracker);
  });

  afterEach(async () => {
    setErrorTracker(undefined);
    await Sentry.close(500);
  });

  it('reports a 5xx once, with ids, route template and no secrets, and returns a safe body', async () => {
    const response = await call('/probe/boom', { 'x-correlation-id': 'cor_trackcase1' }, true);
    await sentry.drain();
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toMatch(/exploded|Bearer|stack| at /);
    const { error } = response.json<{
      error: { code: string; correlationId: string; requestId: string };
    }>();
    expect(error).toMatchObject({ code: 'INTERNAL_ERROR', correlationId: 'cor_trackcase1' });

    expect(sentry.events).toHaveLength(1);
    const event = sentry.events[0];
    expect(event?.level).toBe('error');
    expect(event?.tags).toMatchObject({
      correlation_id: 'cor_trackcase1',
      request_id: error.requestId,
      route: '/probe/boom',
      'http.method': 'GET',
      'http.status_code': '500',
      'error.code': 'INTERNAL_ERROR',
    });
    expect(event?.user).toEqual({ id: 'usr_student1', role: ROLES.STUDENT });
    expect(JSON.stringify(event)).not.toContain('abcdefgh12345678');
  });

  it('links the log line to the report with the event id', async () => {
    await call('/probe/boom', {}, true);
    await sentry.drain();
    const failed = lines.find((line) => line.message === 'request failed');
    expect(failed).toMatchObject({
      errorTracked: true,
      sentryEventId: expect.any(String) as string,
    });
    expect(sentry.events[0]).toMatchObject({ event_id: failed?.sentryEventId });
  });

  it('does not report validation failures or ordinary 4xx', async () => {
    await call('/probe/invalid');
    await call('/probe/missing');
    await call('/probe/boom'); // no session: 401
    await sentry.drain();
    expect(sentry.events).toHaveLength(0);
  });

  it('reports access denials as a throttled warning, once a minute per route', async () => {
    for (let i = 0; i < 5; i += 1) await call('/probe/refused', {}, true);
    await sentry.drain();
    expect(sentry.events).toHaveLength(1);
    expect(sentry.events[0]?.level).toBe('warning');
    expect(sentry.events[0]?.tags).toMatchObject({ component: 'security', priority: 'P3' });
  });

  it('reports a payment gateway failure where it happens, once, with the provider', async () => {
    const response = await call('/probe/payment', { 'x-correlation-id': 'cor_paycase001' });
    await sentry.drain();
    expect(response.statusCode).toBe(502);
    expect(sentry.events).toHaveLength(1);
    expect(sentry.events[0]?.tags).toMatchObject({
      component: 'payment',
      provider: 'razorpay-gateway',
      priority: 'P1',
      correlation_id: 'cor_paycase001',
    });
  });

  it('keeps answering when the tracker is down or slow', async () => {
    await Sentry.close(500);
    const dead = fakeSentry({
      transport: () => ({
        send: () => Promise.reject(new Error('sentry unreachable')),
        flush: () => Promise.resolve(false),
      }),
    });
    setErrorTracker(dead.tracker);
    const started = performance.now();
    const responses = await Promise.all(
      Array.from({ length: 30 }, () => call('/probe/boom', {}, true)),
    );
    expect(responses.every((response) => response.statusCode === 500)).toBe(true);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
