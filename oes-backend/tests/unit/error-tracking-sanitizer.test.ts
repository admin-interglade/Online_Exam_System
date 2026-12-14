import { describe, expect, it } from 'vitest';

import {
  containsSecret,
  normalizeMessage,
  sanitizeForTracking,
  scrubText,
} from '../../src/error-tracking/error-sanitizer.js';

const JWT =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk0';

describe('error tracking sanitizer', () => {
  it('masks secrets by key at any depth', () => {
    const clean = sanitizeForTracking({
      password: 'hunter2',
      nested: { accessToken: 'abc', deeper: [{ otp: '123456', note: 'fine' }] },
      headers: { authorization: 'Bearer abcdefghijklmnop', cookie: 'sid=1' },
      cardNumber: '4111111111111111',
    });
    const text = JSON.stringify(clean);
    expect(text).not.toMatch(/hunter2|abcdefgh|123456|sid=1|4111111111111111/);
    expect(text).toContain('fine');
  });

  it('never keeps student answers, question content, bodies or personal details', () => {
    const clean = sanitizeForTracking({
      answers: [{ questionId: 'q1', selectedOptionId: 'o3' }],
      selectedOptionId: 'o3',
      correctAnswer: 'B',
      questionText: 'What is 2 + 2?',
      options: ['3', '4'],
      explanation: 'because',
      body: { anything: 1 },
      email: 'student@example.com',
      phone: '9999999999',
      dateOfBirth: '2012-01-01',
      address: '1 Main Road',
      operation: 'exam.answer.save',
    });
    const text = JSON.stringify(clean);
    expect(text).not.toMatch(/o3|What is 2|because|student@|9999999999|2012-01-01|Main Road/);
    expect(clean).toMatchObject({ operation: 'exam.answer.save' });
  });

  it('removes images and long encoded blobs from text', () => {
    const image = `data:image/jpeg;base64,${'A'.repeat(300)}`;
    expect(scrubText(`frame ${image} failed`)).toBe('frame [REDACTED_IMAGE] failed');
    expect(scrubText(`blob ${'Qm9'.repeat(100)}`)).toContain('[BLOB]');
  });

  it('scrubs tokens inside exception messages', () => {
    const text = scrubText(`request failed with Bearer abcdefgh12345678 and ${JWT}`);
    expect(text).not.toContain('abcdefgh12345678');
    expect(text).not.toContain(JWT);
  });

  it('handles cycles, errors and depth without throwing', () => {
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    const deep = { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: 1 } } } } } } } } } };
    expect(() =>
      sanitizeForTracking({ loop, deep, error: new Error('x Bearer abcdefgh12345678') }),
    ).not.toThrow();
    const result = sanitizeForTracking({ loop, error: new Error('x') }) as Record<string, unknown>;
    expect((result.loop as Record<string, unknown>).self).toBe('[Circular]');
    expect(result.error).toMatchObject({ name: 'Error', message: 'x' });
  });

  it('normalizes ids so similar errors group', () => {
    expect(normalizeMessage('attempt 481516 not found')).toBe(
      normalizeMessage('attempt 234234 not found'),
    );
    expect(normalizeMessage('row 3f2504e0-4f89-11d3-9a0c-0305e82c3301 missing')).toBe(
      'row <id> missing',
    );
  });

  it('flags an event that still carries a secret', () => {
    expect(containsSecret({ message: `token ${JWT}` })).toBe(true);
    expect(containsSecret({ message: 'Bearer abcdefghijklmnop' })).toBe(true);
    expect(containsSecret({ message: 'all clean', tags: { route: '/api/v1/x' } })).toBe(false);
  });
});
