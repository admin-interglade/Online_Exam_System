import { afterEach, describe, expect, it } from 'vitest';

import { ALLOWED_ORIGIN, buildTestApp, type TestApp } from '../helpers/test-app.js';

/**
 * Cross-browser contract of the HTTP layer (docs/browser-support.md in oes-frontend).
 * Chromium, Firefox and WebKit all run the same CORS preflight, but they differ in how they
 * spell it (header-name case, order, extra fetch-metadata headers). These tests send the
 * preflights the way each engine does, so a change to the allowlist cannot silently break one.
 */
let current: TestApp | undefined;

async function start() {
  const built = await buildTestApp();
  current = built.app;
  return built.app;
}

afterEach(async () => {
  await current?.close();
  current = undefined;
});

const ENGINES = [
  {
    name: 'Chromium',
    headers: {
      'user-agent': 'Mozilla/5.0 Chrome/126.0 Safari/537.36',
      'access-control-request-headers': 'content-type,x-correlation-id,traceparent',
      'sec-fetch-mode': 'cors',
    },
  },
  {
    name: 'Firefox',
    headers: {
      'user-agent': 'Mozilla/5.0 Gecko/20100101 Firefox/128.0',
      'access-control-request-headers': 'content-type,traceparent,x-correlation-id',
      'sec-fetch-mode': 'cors',
    },
  },
  {
    name: 'WebKit (Safari)',
    headers: {
      'user-agent': 'Mozilla/5.0 AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
      // Safari upper-cases nothing and sends the list in request order.
      'access-control-request-headers': 'x-correlation-id, content-type, idempotency-key',
    },
  },
] as const;

describe.each(ENGINES)('CORS preflight as sent by $name', ({ headers }) => {
  it('answers 204 with credentials and every requested header allowed', async () => {
    const app = await start();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/auth/login',
      headers: { origin: ALLOWED_ORIGIN, 'access-control-request-method': 'POST', ...headers },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    const allowed = String(response.headers['access-control-allow-headers'])
      .toLowerCase()
      .split(',')
      .map((name) => name.trim());
    const requested = String(headers['access-control-request-headers'])
      .split(',')
      .map((name) => name.trim());
    for (const name of requested) expect(allowed).toContain(name);
    // A wildcard origin is incompatible with credentials in every engine.
    expect(response.headers['access-control-allow-origin']).not.toBe('*');
    expect(String(response.headers.vary)).toMatch(/origin/i);
  });

  it('refuses a headers list outside the allowlist without leaking CORS approval', async () => {
    const app = await start();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/auth/login',
      headers: {
        origin: ALLOWED_ORIGIN,
        'access-control-request-method': 'POST',
        ...headers,
        'access-control-request-headers': 'x-not-allowed',
      },
    });
    const allowed = String(response.headers['access-control-allow-headers'] ?? '').toLowerCase();
    expect(allowed).not.toContain('x-not-allowed');
  });
});

describe('Responses every engine must be able to read', () => {
  it('exposes the troubleshooting headers to scripts on actual (non-preflight) responses', async () => {
    const app = await start();
    const response = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: ALLOWED_ORIGIN },
    });
    const exposed = String(response.headers['access-control-expose-headers']).toLowerCase();
    for (const name of ['x-request-id', 'x-correlation-id', 'retry-after']) {
      expect(exposed).toContain(name);
    }
  });

  it('sends security headers that no supported engine mishandles', async () => {
    const app = await start();
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
