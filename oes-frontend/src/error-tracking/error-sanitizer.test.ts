import { describe, expect, it } from 'vitest';

import { cleanText, safeRoute, sanitizeForTracking, stillLooksSecret } from './error-sanitizer';

describe('sanitizeForTracking', () => {
  it('redacts secrets by key name, at any depth', () => {
    const out = sanitizeForTracking({
      password: 'hunter2',
      nested: { accessToken: 'abc', deeper: [{ otp: '123456', ok: 'fine' }] },
      Authorization: 'Bearer abcdefghij',
    }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/hunter2|abcdefghij|123456/);
    expect(out.password).toBe('[REDACTED]');
    expect(JSON.stringify(out)).toContain('fine');
  });

  it('never lets exam content or the student answers through', () => {
    const out = sanitizeForTracking({
      questionText: 'What is 2+2?',
      selectedOption: 'B',
      answers: [{ questionId: 'q1', answer: '4' }],
      correctAnswer: 'B',
      options: ['A', 'B'],
      examId: 'e1',
    }) as Record<string, unknown>;
    expect(out.questionText).toBe('[REDACTED]');
    expect(out.selectedOption).toBe('[REDACTED]');
    expect(out.answers).toBe('[REDACTED]');
    expect(out.correctAnswer).toBe('[REDACTED]');
    expect(out.options).toBe('[REDACTED]');
    expect(out.examId).toBe('e1');
  });

  it('removes personal data keys, snapshots and images', () => {
    const out = sanitizeForTracking({
      email: 'a@b.com',
      phone: '9999999999',
      dateOfBirth: '2010-01-01',
      snapshot: 'data:image/png;base64,AAAA',
      note: 'see data:image/png;base64,AAAABBBB here',
    }) as Record<string, unknown>;
    expect(out.email).toBe('[REDACTED]');
    expect(out.phone).toBe('[REDACTED]');
    expect(out.dateOfBirth).toBe('[REDACTED]');
    expect(out.snapshot).toBe('[REDACTED]');
    expect(String(out.note)).not.toContain('base64,AAAA');
  });

  it('masks tokens and card numbers found inside plain text', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    const text = cleanText(`failed with ${jwt} and card 4111 1111 1111 1111 for a@b.com`);
    expect(text).not.toContain(jwt);
    expect(text).not.toContain('4111 1111 1111 1111');
    expect(text).not.toContain('a@b.com');
  });

  it('handles cycles, errors, deep objects and big arrays without throwing', () => {
    const cyclic: Record<string, unknown> = { name: 'x' };
    cyclic.self = cyclic;
    expect(() => sanitizeForTracking(cyclic)).not.toThrow();
    expect(() => sanitizeForTracking(new Error('boom'))).not.toThrow();
    const deep = { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } };
    expect(JSON.stringify(sanitizeForTracking(deep))).toContain('TRUNCATED');
    expect(
      (sanitizeForTracking(Array.from({ length: 500 }, (_, i) => i)) as unknown[]).length,
    ).toBe(40);
  });
});

describe('routes and secret scan', () => {
  it('reduces a URL to its route template, without query string or ids', () => {
    expect(
      safeRoute(
        'https://x.test/api/v1/student/exam-attempts/0b9d3f4e-1111-4222-8333-944455556666/answers?token=abc',
      ),
    ).toBe('/api/v1/student/exam-attempts/:id/answers');
    expect(safeRoute('/app/exams/12345?x=1#top')).toBe('/app/exams/:id');
  });

  it('detects payloads that still look like secrets', () => {
    expect(stillLooksSecret('{"a":"Bearer abcdefghijkl"}')).toBe(true);
    expect(stillLooksSecret('{"a":"data:image/png;base64,AAA"}')).toBe(true);
    expect(stillLooksSecret('{"a":"plain"}')).toBe(false);
  });
});
