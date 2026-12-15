import { pino } from 'pino';
import { describe, expect, it } from 'vitest';

import { isProviderError } from '../../src/integrations/index.js';
import {
  Msg91WidgetVerifier,
  sameMobile,
} from '../../src/integrations/msg91/msg91-widget-verifier.js';

const silent = pino({ level: 'silent' });

function verifierAnswering(body: unknown, status = 200) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = ((url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(init?.body as string) as unknown });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }) as typeof fetch;
  const verifier = new Msg91WidgetVerifier({
    authKey: 'test-auth-key-123',
    timeoutMs: 1_000,
    logger: silent,
    fetchImpl,
  });
  return { verifier, calls };
}

async function kindOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'resolved';
  } catch (error: unknown) {
    return isProviderError(error) ? error.kind : 'other';
  }
}

describe('Msg91WidgetVerifier', () => {
  it('sends the auth key and token and returns the verified number', async () => {
    const { verifier, calls } = verifierAnswering({ type: 'success', message: '919876543210' });
    await expect(verifier.verifyAccessToken('jwt-from-widget')).resolves.toEqual({
      mobileDigits: '919876543210',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://control.msg91.com/api/v5/widget/verifyAccessToken');
    expect(calls[0]?.body).toEqual({
      authkey: 'test-auth-key-123',
      'access-token': 'jwt-from-widget',
    });
  });

  it('treats an HTTP 200 error body as a rejected token', async () => {
    const { verifier } = verifierAnswering({ type: 'error', code: 201, message: 'invalid token' });
    expect(await kindOf(verifier.verifyAccessToken('bad'))).toBe('unauthorized');
  });

  it('fails closed when success carries no mobile number', async () => {
    const { verifier } = verifierAnswering({ type: 'success', message: 'verified' });
    expect(await kindOf(verifier.verifyAccessToken('jwt'))).toBe('invalid_response');
  });
});

describe('sameMobile', () => {
  it('matches the same number with or without the country code', () => {
    expect(sameMobile('919876543210', '+919876543210')).toBe(true);
    expect(sameMobile('9876543210', '+919876543210')).toBe(true);
    expect(sameMobile('919876543210', '9876543210')).toBe(true);
  });

  it('rejects a different number', () => {
    expect(sameMobile('919876543211', '+919876543210')).toBe(false);
    expect(sameMobile('', '+919876543210')).toBe(false);
    expect(sameMobile('876543210', '+919876543210')).toBe(false);
  });
});
