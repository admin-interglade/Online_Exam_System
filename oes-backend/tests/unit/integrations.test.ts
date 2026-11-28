import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ProviderError } from '../../src/integrations/errors.js';
import { createHttpClient } from '../../src/integrations/http/http-client.js';
import { InMemoryIdempotencyStore } from '../../src/integrations/webhooks/idempotency.js';
import {
  computeHmacSignature,
  verifyHmacSignature,
} from '../../src/integrations/webhooks/signature.js';
import { runWithRequestContext } from '../../src/observability/request-context.js';

const logger = pino({ level: 'silent' });

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function client(fetchImpl: typeof fetch, maxRetries = 2) {
  return createHttpClient({
    provider: 'test',
    baseUrl: 'https://provider.test/v1',
    timeoutMs: 50,
    maxRetries,
    logger,
    fetchImpl,
    retryCapMs: 1,
  });
}

describe('http client', () => {
  it('refuses non-HTTPS provider URLs', () => {
    expect(() =>
      createHttpClient({
        provider: 'x',
        baseUrl: 'http://provider.test',
        timeoutMs: 1,
        maxRetries: 0,
        logger,
      }),
    ).toThrow(/https/);
  });

  it('retries transient failures for idempotent requests', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const response = await client(fetchImpl).request({ method: 'GET', path: '/status' });
    expect(response.data).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((fetchImpl.mock.calls[0]?.[0] as URL).href).toBe('https://provider.test/v1/status');
  });

  it('does not retry a POST without an idempotency key', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(503, {}));
    await expect(
      client(fetchImpl).request({ method: 'POST', path: '/send', body: {} }),
    ).rejects.toMatchObject({
      kind: 'upstream',
      status: 503,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries a POST that carries an idempotency key and sends the key', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(jsonResponse(201, { id: 'm-1' }));
    await client(fetchImpl).request({
      method: 'POST',
      path: '/send',
      body: {},
      idempotencyKey: 'k-1',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const headers = fetchImpl.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(headers['idempotency-key']).toBe('k-1');
  });

  it('does not retry permanent client errors', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(400, {}));
    await expect(client(fetchImpl).request({ method: 'GET', path: '/x' })).rejects.toMatchObject({
      kind: 'bad_request',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('normalizes timeouts', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    });
    await expect(
      client(fetchImpl, 0).request({ method: 'GET', path: '/slow' }),
    ).rejects.toMatchObject({
      kind: 'timeout',
    });
  });

  it('validates response payloads against the schema', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { id: 42 }));
    await expect(
      client(fetchImpl).request({
        method: 'GET',
        path: '/x',
        schema: z.object({ id: z.string() }),
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it('forwards the request correlation ID', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, {}));
    await runWithRequestContext(
      { correlationId: 'corr-123', ip: '::1', userAgent: undefined, principal: null },
      () => client(fetchImpl).request({ method: 'GET', path: '/x' }),
    );
    const headers = fetchImpl.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers['x-request-id']).toBe('corr-123');
  });

  it('keeps requests on the provider origin', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      client(fetchImpl).request({ method: 'GET', path: 'https://evil.test/x' }),
    ).rejects.toThrow(/origin/);
    expect(fetchImpl).not.toHaveBeenCalled();
    fetchImpl.mockResolvedValue(jsonResponse(200, {}));
    await client(fetchImpl).request({ method: 'GET', path: '//evil.test/x' });
    expect((fetchImpl.mock.calls[0]?.[0] as URL).href).toBe('https://provider.test/v1/evil.test/x');
  });
});

describe('webhook signatures', () => {
  const secret = 'whsec_test';
  const rawBody = Buffer.from('{"id":"evt_1"}');
  const now = new Date('2026-11-28T10:00:00Z');
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const signature = computeHmacSignature(secret, timestamp, rawBody);

  it('accepts a valid, fresh signature', () => {
    expect(verifyHmacSignature({ secret, rawBody, signature, timestamp, now })).toEqual({
      valid: true,
    });
  });

  it('rejects tampered bodies, stale timestamps and missing headers', () => {
    expect(
      verifyHmacSignature({
        secret,
        rawBody: Buffer.from('{"id":"evt_2"}'),
        signature,
        timestamp,
        now,
      }),
    ).toEqual({
      valid: false,
      reason: 'mismatch',
    });
    const later = new Date(now.getTime() + 301_000);
    expect(verifyHmacSignature({ secret, rawBody, signature, timestamp, now: later })).toEqual({
      valid: false,
      reason: 'stale',
    });
    expect(verifyHmacSignature({ secret, rawBody, signature: undefined, timestamp, now })).toEqual({
      valid: false,
      reason: 'missing',
    });
  });
});

describe('idempotency store', () => {
  it('detects duplicates until the claim expires or is released', async () => {
    let clock = 0;
    const store = new InMemoryIdempotencyStore(() => clock);
    expect(await store.claim('payments', 'evt_1', 60)).toBe('claimed');
    expect(await store.claim('payments', 'evt_1', 60)).toBe('duplicate');
    expect(await store.claim('sms', 'evt_1', 60)).toBe('claimed');
    clock = 61_000;
    expect(await store.claim('payments', 'evt_1', 60)).toBe('claimed');
    await store.release('payments', 'evt_1');
    expect(await store.claim('payments', 'evt_1', 60)).toBe('claimed');
  });
});
