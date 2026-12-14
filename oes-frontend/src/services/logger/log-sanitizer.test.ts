import { describe, expect, it } from 'vitest';

import { isSensitiveKey, REDACTED, sanitizeForLog, sanitizeString } from './log-sanitizer';

describe('sanitizeForLog: keys', () => {
  it('masks every sensitive field named in the ticket, whatever its spelling', () => {
    const input = {
      password: 'p',
      confirmPassword: 'p',
      otp: '123456',
      accessToken: 'a',
      refresh_token: 'r',
      Authorization: 'Bearer abc.def',
      cookie: 'c=1',
      'set-cookie': 's',
      apiKey: 'k',
      clientSecret: 's',
      cardNumber: '4111111111111111',
      cvv: '123',
      bankAccountNumber: '1234567890',
      upiId: 'a@upi',
      webhookSecret: 'w',
      razorpay_signature: 'sig',
    };
    const out = sanitizeForLog(input) as Record<string, unknown>;
    for (const key of Object.keys(input)) expect(out[key]).toBe(REDACTED);
  });

  it('keeps ordinary fields, including the ids the logs depend on', () => {
    const out = sanitizeForLog({
      attemptId: 'att_1',
      userId: 'usr_1',
      errorCode: 'ANSWER_SAVE_FAILED',
      fingerprint: 'abc',
      otpRequired: true,
    });
    expect(out).toEqual({
      attemptId: 'att_1',
      userId: 'usr_1',
      errorCode: 'ANSWER_SAVE_FAILED',
      fingerprint: 'abc',
      otpRequired: true,
    });
    expect(isSensitiveKey('questionId')).toBe(false);
  });

  it('removes webcam and proctoring snapshots by key', () => {
    const out = sanitizeForLog({ snapshot: 'x', webcamImage: 'y', photoUrl: 'z' }) as Record<
      string,
      unknown
    >;
    expect(Object.values(out)).toEqual([REDACTED, REDACTED, REDACTED]);
  });
});

describe('sanitizeForLog: structure', () => {
  it('works through nested objects and arrays', () => {
    const out = sanitizeForLog({ a: [{ b: { password: 'x', ok: 1 } }] });
    expect(out).toEqual({ a: [{ b: { password: REDACTED, ok: 1 } }] });
  });

  it('survives cycles and very deep objects', () => {
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    expect((sanitizeForLog(loop) as Record<string, unknown>).self).toBe('[Circular]');
    let deep: Record<string, unknown> = { end: true };
    for (let index = 0; index < 20; index += 1) deep = { next: deep };
    expect(JSON.stringify(sanitizeForLog(deep))).toContain('[Truncated]');
  });

  it('keeps a value that appears twice (not a cycle)', () => {
    const shared = { n: 1 };
    expect(sanitizeForLog({ a: shared, b: shared })).toEqual({ a: { n: 1 }, b: { n: 1 } });
  });

  it('reduces an Error to name, safe code and sanitized message, with no stack', () => {
    const error = new Error('failed for a.person@example.com with Bearer abcdef123456', {
      cause: new Error('inner token=abc123'),
    });
    const out = sanitizeForLog(error) as Record<string, unknown>;
    expect(out.name).toBe('Error');
    expect(out.message).not.toContain('a.person');
    expect(out.message).not.toContain('abcdef123456');
    expect(out).not.toHaveProperty('stack');
    expect((out.cause as Record<string, unknown>).message).toBeDefined();
  });

  it('handles binary values, functions and bigint without throwing', () => {
    const out = sanitizeForLog({ f: () => 1, big: 10n, bytes: new Uint8Array(4) }) as Record<
      string,
      unknown
    >;
    expect(out.big).toBe('10');
    expect(out.bytes).toBe('[Binary]');
    expect(out.f).toBeUndefined();
  });

  it('limits huge arrays and long strings', () => {
    const out = sanitizeForLog({ list: Array.from({ length: 500 }, (_, i) => i) }) as {
      list: unknown[];
    };
    expect(out.list.length).toBeLessThan(60);
    expect((sanitizeForLog('x'.repeat(5000)) as string).length).toBeLessThan(1100);
  });
});

describe('sanitizeString', () => {
  it('removes JWTs, bearer tokens and image data URLs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.c2lnbmF0dXJl';
    expect(sanitizeString(`token ${jwt} here`)).not.toContain('eyJhbGci');
    expect(sanitizeString('Authorization: Bearer abc123def456')).not.toContain('abc123def456');
    expect(sanitizeString('img data:image/png;base64,iVBORw0KGgoAAA== end')).toContain(
      '[REDACTED_IMAGE]',
    );
  });

  it('masks sensitive query parameters but keeps the rest of the URL', () => {
    const text = sanitizeString('GET /x?page=2&token=SECRET123&code=987654&sort=asc');
    expect(text).toContain('page=2');
    expect(text).toContain('sort=asc');
    expect(text).not.toContain('SECRET123');
    expect(text).not.toContain('987654');
  });

  it('masks card numbers that pass the Luhn check, not other long numbers', () => {
    expect(sanitizeString('card 4111 1111 1111 1111 paid')).toContain('[REDACTED_CARD]');
    expect(sanitizeString('order 1234567890123456')).toContain('1234567890123456');
  });

  it('shortens e-mail addresses', () => {
    const text = sanitizeString('sent to student.name@example.com now');
    expect(text).toContain('s***@example.com');
    expect(text).not.toContain('student.name');
  });
});
