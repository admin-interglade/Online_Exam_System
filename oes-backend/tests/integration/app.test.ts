import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { App } from '../../src/app.js';
import { ROLES } from '../../src/common/constants/roles.js';
import { AppError } from '../../src/common/errors/app-error.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { SessionResolver } from '../../src/common/security/session.js';
import { requireAccess, requireAuth } from '../../src/middleware/auth.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type TestApp,
  type TestAppOptions,
} from '../helpers/test-app.js';

let current: TestApp | undefined;

async function start(options: TestAppOptions = {}) {
  const built = await buildTestApp(options);
  current = built.app;
  return built;
}

afterEach(async () => {
  await current?.close();
  current = undefined;
});

/** Routes that exist only in tests, to exercise the shared pipeline. */
function probeRoutes(app: App) {
  const { api } = app;
  api.post(
    '/probe/validate',
    { schema: { body: z.object({ name: z.string().min(1), age: z.number().int().min(0) }) } },
    (request) => ({ data: request.body }),
  );
  api.get('/probe/crash', () => {
    throw new Error('relation "secret_table" does not exist');
  });
  api.get('/probe/conflict', () => {
    throw AppError.conflict('Already exists.');
  });
  api.post('/probe/write', () => ({ data: { ok: true } }));
  api.get('/probe/protected', { preHandler: requireAuth }, (request) => ({
    data: { userId: request.principal?.userId },
  }));
  api.get(
    '/probe/admin',
    { preHandler: requireAccess({ anyRole: [ROLES.ORGANIZATION_ADMIN] }) },
    () => ({ data: { ok: true } }),
  );
  api.get('/probe/audit', { preHandler: requireAuth }, async () => {
    const event = await app.deps.audit.record({
      action: 'foundation.probe.executed',
      outcome: 'success',
      resource: { type: 'probe' },
    });
    return { data: { correlationId: event.correlationId, actorId: event.actor.id } };
  });
}

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    userId: 'user-1',
    sessionId: 'session-1',
    roles: [ROLES.SCHOOL_ADMIN],
    permissions: [],
    tenant: { organizationId: 'org-1', schoolId: 'school-1' },
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  };
}

function resolverFor(value: Principal | null): SessionResolver {
  return { resolve: () => Promise.resolve(value) };
}

describe('health endpoints', () => {
  it('reports liveness with correlation and security headers', async () => {
    const { app } = await start();
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-hjkmnp-tv-z]{26}$/);
    expect(response.headers['x-correlation-id']).toMatch(/^cor_[0-9a-hjkmnp-tv-z]{26}$/);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('is ready when critical checks pass', async () => {
    const { app } = await start();
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ok',
      checks: [{ name: 'database', status: 'ok' }],
    });
  });

  it('returns 503 without leaking failure details when a critical check fails', async () => {
    const { app } = await start({
      healthChecks: [
        {
          name: 'database',
          critical: true,
          check: () => Promise.reject(new Error('password authentication failed')),
        },
      ],
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ status: 'unavailable' });
    expect(response.body).not.toContain('password');
  });
});

describe('readiness dependencies', () => {
  it('stays 200 (degraded) when only a non-critical dependency fails, naming it', async () => {
    const { app } = await start({
      healthChecks: [
        { name: 'database', critical: true, check: () => Promise.resolve() },
        {
          name: 'redis',
          critical: false,
          check: () => Promise.reject(new Error('redis://secret')),
        },
      ],
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'degraded',
      dependencies: { database: 'healthy', redis: 'unhealthy' },
    });
    expect(response.body).not.toContain('secret');
  });

  it('returns 503 while the instance drains, and liveness stays 200', async () => {
    const { app } = await start();
    app.deps.health.markShuttingDown();
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(503);
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });
});

describe('correlation IDs', () => {
  it('echoes a safe incoming request ID and replaces an unsafe one', async () => {
    const { app } = await start();
    const echoed = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'client-req-0001' },
    });
    expect(echoed.headers['x-request-id']).toBe('client-req-0001');
    const replaced = await app.inject({
      method: 'GET',
      url: '/health/live',
      // Header injection (CR/LF) is refused by Node itself; this value is legal HTTP but not log-safe.
      headers: { 'x-request-id': 'bad id <script>; Injected=1' },
    });
    expect(replaced.headers['x-request-id']).not.toContain('Injected');
    expect(replaced.headers['x-request-id']).toMatch(/^req_[0-9a-hjkmnp-tv-z]{26}$/);
  });
});

describe('error responses', () => {
  it('returns the standard envelope for unknown routes', async () => {
    const { app } = await start();
    const response = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
        correlationId: response.headers['x-correlation-id'],
        requestId: response.headers['x-request-id'],
      },
    });
  });

  it('reports validation failures with field paths', async () => {
    const { app } = await start({ routes: probeRoutes });
    const response = await app.inject({
      method: 'POST',
      url: '/probe/validate',
      payload: { name: '', age: -1 },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json<{ error: { code: string; details: { field: string }[] } }>();
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.details.map((detail) => detail.field).sort()).toEqual([
      'body.age',
      'body.name',
    ]);
  });

  it('rejects malformed JSON and oversized bodies safely', async () => {
    const { app } = await start({ routes: probeRoutes, env: { BODY_LIMIT_BYTES: '1024' } });
    const malformed = await app.inject({
      method: 'POST',
      url: '/probe/validate',
      headers: { 'content-type': 'application/json' },
      payload: '{"name":',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } });

    const oversized = await app.inject({
      method: 'POST',
      url: '/probe/validate',
      payload: { name: 'x'.repeat(2_000), age: 1 },
    });
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  });

  it('hides internal error details', async () => {
    const { app } = await start({ routes: probeRoutes });
    const response = await app.inject({ method: 'GET', url: '/probe/crash' });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
    expect(response.body).not.toContain('secret_table');
  });

  it('passes AppError status and message through', async () => {
    const { app } = await start({ routes: probeRoutes });
    const response = await app.inject({ method: 'GET', url: '/probe/conflict' });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      error: { code: 'CONFLICT', message: 'Already exists.' },
    });
  });
});

describe('CORS and CSRF', () => {
  it('allows only configured origins, with credentials', async () => {
    const { app } = await start();
    const allowed = await app.inject({
      method: 'OPTIONS',
      url: '/health/live',
      headers: { origin: ALLOWED_ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await app.inject({
      method: 'OPTIONS',
      url: '/health/live',
      headers: { origin: 'https://evil.test', 'access-control-request-method': 'POST' },
    });
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects cookie-authenticated writes from untrusted origins', async () => {
    const { app } = await start({ routes: probeRoutes });
    const cookie = 'oes_session=abc';
    const evil = await app.inject({
      method: 'POST',
      url: '/probe/write',
      headers: { cookie, origin: 'https://evil.test' },
    });
    expect(evil.statusCode).toBe(403);
    expect(evil.json()).toMatchObject({ error: { code: 'ORIGIN_NOT_ALLOWED' } });

    const noOrigin = await app.inject({ method: 'POST', url: '/probe/write', headers: { cookie } });
    expect(noOrigin.statusCode).toBe(403);

    const trusted = await app.inject({
      method: 'POST',
      url: '/probe/write',
      headers: { cookie, origin: ALLOWED_ORIGIN },
    });
    expect(trusted.statusCode).toBe(200);

    const serverToServer = await app.inject({ method: 'POST', url: '/probe/write' });
    expect(serverToServer.statusCode).toBe(200);
  });
});

describe('HTTPS enforcement', () => {
  it('rejects plain HTTP except for probes, and trusts X-Forwarded-Proto only from trusted proxies', async () => {
    const { app } = await start({
      routes: probeRoutes,
      env: { REQUIRE_HTTPS: 'true', TRUST_PROXY: '127.0.0.1' },
    });

    const plain = await app.inject({ method: 'GET', url: '/probe/conflict' });
    expect(plain.statusCode).toBe(403);
    expect(plain.json()).toMatchObject({ error: { code: 'HTTPS_REQUIRED' } });
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);

    const viaProxy = await app.inject({
      method: 'GET',
      url: '/probe/conflict',
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(viaProxy.statusCode).toBe(409);
    expect(viaProxy.headers['strict-transport-security']).toContain('max-age=31536000');

    // Same header from a peer that is not a trusted proxy: ignored.
    await app.close();
    const { app: untrusted } = await start({
      routes: probeRoutes,
      env: { REQUIRE_HTTPS: 'true', TRUST_PROXY: '203.0.113.7' },
    });
    const spoofed = await untrusted.inject({
      method: 'GET',
      url: '/probe/conflict',
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(spoofed.statusCode).toBe(403);
  });
});

describe('rate limiting', () => {
  it('returns 429 with Retry-After once the limit is exceeded, but never throttles probes', async () => {
    const { app } = await start({ routes: probeRoutes, env: { RATE_LIMIT_MAX: '2' } });
    for (let i = 0; i < 2; i++) await app.inject({ method: 'GET', url: '/probe/conflict' });
    const limited = await app.inject({ method: 'GET', url: '/probe/conflict' });
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });
});

describe('authentication and authorization guards', () => {
  it('fails closed with no session resolver configured', async () => {
    const { app } = await start({ routes: probeRoutes });
    const response = await app.inject({ method: 'GET', url: '/probe/protected' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  });

  it('rejects expired sessions', async () => {
    const { app } = await start({
      routes: probeRoutes,
      sessionResolver: resolverFor(principal({ expiresAt: new Date(0) })),
    });
    expect((await app.inject({ method: 'GET', url: '/probe/protected' })).statusCode).toBe(401);
  });

  it('enforces role requirements', async () => {
    const { app } = await start({ routes: probeRoutes, sessionResolver: resolverFor(principal()) });
    expect((await app.inject({ method: 'GET', url: '/probe/protected' })).json()).toEqual({
      data: { userId: 'user-1' },
    });
    const denied = await app.inject({ method: 'GET', url: '/probe/admin' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });

  it('allows principals that meet the requirement', async () => {
    const { app } = await start({
      routes: probeRoutes,
      sessionResolver: resolverFor(
        principal({ roles: [ROLES.ORGANIZATION_ADMIN], tenant: { organizationId: 'org-1' } }),
      ),
    });
    expect((await app.inject({ method: 'GET', url: '/probe/admin' })).statusCode).toBe(200);
  });

  it('gives audit events the request correlation ID and actor', async () => {
    const { app, auditSink } = await start({
      routes: probeRoutes,
      sessionResolver: resolverFor(principal()),
    });
    const response = await app.inject({
      method: 'GET',
      url: '/probe/audit',
      headers: { 'x-correlation-id': 'audit-corr-01' },
    });
    expect(response.json()).toEqual({
      data: { correlationId: 'audit-corr-01', actorId: 'user-1' },
    });
    expect(auditSink.events).toHaveLength(1);
  });
});

describe('OpenAPI', () => {
  it('serves an OpenAPI 3.1 document generated from route schemas', async () => {
    const { app } = await start();
    const response = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(response.statusCode).toBe(200);
    const spec = response.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/health/live', '/health/ready']),
    );
  });

  it('is not exposed in production by default', async () => {
    const { app } = await start({
      env: {
        APP_ENV: 'production',
        DATABASE_SSL_MODE: 'verify-full',
        CORS_ALLOWED_ORIGINS: 'https://exams.test',
        COOKIE_SECRET: 'Zq8v1n4Lk2Rt7Yw9Pm3Xc6Bd0Hs5Jf8Ga2Ue4Wi7Oo',
        REQUIRE_HTTPS: 'true',
        TRUST_PROXY: '127.0.0.1',
        CAPTCHA_PROVIDER: 'turnstile',
        CAPTCHA_SECRET_KEY: 'test-captcha-secret',
        AUTH_PASSWORD_RESET_URL: 'https://exams.test/reset-password',
        AUTH_INVITATION_URL: 'https://exams.test/accept-invitation',
        CERTIFICATES_PUBLIC_API_URL: 'https://exams.test/api/v1',
        CERTIFICATES_VERIFY_URL: 'https://exams.test/verify',
      },
    });
    const response = await app.inject({
      method: 'GET',
      url: '/docs/json',
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(response.statusCode).toBe(404);
  });
});
