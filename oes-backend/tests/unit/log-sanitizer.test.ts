import { describe, expect, it } from 'vitest';

import {
  isSensitiveKey,
  luhnValid,
  REDACTED,
  sanitizeLogValue,
  sanitizeString,
} from '../../src/observability/log-sanitizer.js';

const JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

describe('log sanitizer: keys', () => {
  it.each([
    'password',
    'confirmPassword',
    'newPassword',
    'otp',
    'accessToken',
    'access_token',
    'refresh-token',
    'Authorization',
    'cookie',
    'Set-Cookie',
    'apiKey',
    'x-api-key',
    'clientSecret',
    'cardNumber',
    'cvv',
    'bankAccountNumber',
    'upiId',
    'webhookSecret',
    'userPassword',
  ])('masks %s', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
    expect(sanitizeLogValue({ [key]: 'value-1234' })).toEqual({ [key]: REDACTED });
  });

  it.each(['userId', 'attemptId', 'examId', 'correlationId', 'statusCode', 'pincode', 'tokenType'])(
    'keeps %s',
    (key) => {
      expect(isSensitiveKey(key)).toBe(false);
    },
  );

  it('masks nested objects and arrays', () => {
    const input = {
      user: { id: 'u1', credentials: { password: 'hunter2', otp: '123456' } },
      list: [{ token: 'abc' }, { ok: 1 }],
      headers: { authorization: 'Bearer xyz', 'x-request-id': 'req_1' },
    };
    expect(sanitizeLogValue(input)).toEqual({
      user: { id: 'u1', credentials: { password: REDACTED, otp: REDACTED } },
      list: [{ token: REDACTED }, { ok: 1 }],
      headers: { authorization: REDACTED, 'x-request-id': 'req_1' },
    });
  });

  it('does not change its input and returns the same reference when nothing is sensitive', () => {
    const input = { a: 1, nested: { b: 'plain text' }, list: [1, 2, 3] };
    expect(sanitizeLogValue(input)).toBe(input);
    const secret = { password: 'x' };
    sanitizeLogValue(secret);
    expect(secret.password).toBe('x');
  });

  it('survives cycles and very deep objects', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' };
    cyclic.self = cyclic;
    const result = sanitizeLogValue<Record<string, unknown>>(cyclic);
    expect(result.self).toBe('[Circular]');
    let deep: Record<string, unknown> = { password: 'deepest' };
    for (let level = 0; level < 20; level += 1) deep = { next: deep };
    expect(JSON.stringify(sanitizeLogValue(deep))).not.toContain('deepest');
  });

  it('leaves class instances to the serializers', () => {
    class Handle {
      readonly secret = 'kept-by-serializer';
    }
    const handle = new Handle();
    expect(sanitizeLogValue({ handle }).handle).toBe(handle);
  });
});

describe('log sanitizer: strings', () => {
  it('masks JWTs, bearer headers and query-string secrets inside free text', () => {
    expect(sanitizeString(`token ${JWT} was refused`)).toBe(`token ${REDACTED} was refused`);
    expect(sanitizeString('Authorization: Bearer abcdefgh12345678')).toBe(
      `Authorization: Bearer ${REDACTED}`,
    );
    expect(sanitizeString('GET /verify?token=abc123&page=2')).toBe(
      `GET /verify?token=${REDACTED}&page=2`,
    );
    expect(sanitizeString('GET /x?code=998877&signature=deadbeef')).toBe(
      `GET /x?code=${REDACTED}&signature=${REDACTED}`,
    );
  });

  it('masks e-mail addresses to the first letter and the domain', () => {
    expect(sanitizeString('sent to jane.doe@school.org today')).toBe(
      'sent to j***@school.org today',
    );
  });

  it('masks card numbers that pass the Luhn check and keeps other digits', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(sanitizeString('card 4111 1111 1111 1111 declined')).toBe(`card ${REDACTED} declined`);
    expect(sanitizeString('card 4111-1111-1111-1111 declined')).toBe(`card ${REDACTED} declined`);
    expect(sanitizeString('order 4111111111111112 queued')).toBe('order 4111111111111112 queued');
    expect(sanitizeString('took 123456 ms')).toBe('took 123456 ms');
  });

  it('scans string values under harmless keys', () => {
    const cleaned = sanitizeLogValue({
      message: `failed with ${JWT}`,
      url: 'https://x.example/cb?access_token=zzz',
    });
    expect(JSON.stringify(cleaned)).not.toContain('eyJ');
    expect(JSON.stringify(cleaned)).not.toContain('zzz');
  });
});

describe('log sanitizer: errors', () => {
  it('keeps the error type and sanitizes message, stack and cause', () => {
    class DatabaseError extends Error {}
    const cause = new Error(`upstream said Bearer abcdefgh12345678`);
    const error = new DatabaseError(`connect failed for ${JWT}`, { cause });
    (error as unknown as Record<string, unknown>).password = 'hunter2';
    const cleaned = sanitizeLogValue({ err: error }).err as Error & Record<string, unknown>;
    expect(cleaned).toBeInstanceOf(DatabaseError);
    expect(cleaned.message).toBe(`connect failed for ${REDACTED}`);
    expect(cleaned.stack).not.toContain('eyJ');
    expect(cleaned.password).toBe(REDACTED);
    expect((cleaned.cause as Error).message).toBe(`upstream said Bearer ${REDACTED}`);
    // The original is untouched.
    expect(error.message).toContain('eyJ');
  });

  it('returns the same error when it has nothing to hide', () => {
    const error = new Error('plain failure');
    expect(sanitizeLogValue({ err: error }).err).toBe(error);
  });
});
