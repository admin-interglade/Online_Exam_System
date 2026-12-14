import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LogShipper, toWireEntry } from './log-shipper';
import { type LogEntry } from './log-types';

function entry(message: string, extra: Partial<LogEntry> = {}): LogEntry {
  return {
    timestamp: '2026-12-14T10:00:00.000Z',
    level: 'WARN',
    service: 'oes-frontend',
    environment: 'production',
    message,
    correlationId: 'cor_test_000001',
    ...extra,
  };
}

describe('LogShipper', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('batches entries and sends them after the flush delay', () => {
    const sent: string[] = [];
    const shipper = new LogShipper({
      url: 'https://api/client-logs',
      send: (_u, body) => sent.push(body),
    });
    shipper.add(entry('one'));
    shipper.add(entry('two'));
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(5_000);
    expect(sent).toHaveLength(1);
    expect((JSON.parse(sent[0] ?? '{}') as { entries: LogEntry[] }).entries).toHaveLength(2);
  });

  it('sends at once when a batch is full, never more than the server accepts', () => {
    const sent: string[] = [];
    const shipper = new LogShipper({ url: 'u', send: (_u, body) => sent.push(body) });
    for (let index = 0; index < 45; index += 1) shipper.add(entry(`m${String(index)}`));
    vi.advanceTimersByTime(5_000);
    const sizes = sent.map((body) => (JSON.parse(body) as { entries: unknown[] }).entries.length);
    expect(sizes.every((size) => size <= 20)).toBe(true);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(45);
  });

  it('keeps each request under the body limit and drops an entry that can never fit', () => {
    const sent: string[] = [];
    const shipper = new LogShipper({
      url: 'u',
      send: (_u, body) => sent.push(body),
      maxBodyChars: 2_000,
    });
    const manyKeys = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [`k${String(index)}`, 'x'.repeat(300)]),
    );
    shipper.add(entry('big', { details: manyKeys }));
    for (let index = 0; index < 8; index += 1) {
      shipper.add(entry('medium', { details: { text: 'y'.repeat(400) } }));
    }
    shipper.flush();
    expect(sent.length).toBeGreaterThan(1);
    for (const body of sent) expect(body.length).toBeLessThanOrEqual(2_000);
    expect(sent.join('')).toContain('big');
  });

  it('ignores a failing send and keeps working', () => {
    let calls = 0;
    const shipper = new LogShipper({
      url: 'u',
      send: () => {
        calls += 1;
        throw new Error('offline');
      },
    });
    expect(() => {
      shipper.add(entry('a'));
      shipper.flush();
      shipper.add(entry('b'));
      shipper.flush();
    }).not.toThrow();
    expect(calls).toBe(2);
  });

  it('drops entries above the per-minute limit', () => {
    const sent: string[] = [];
    const shipper = new LogShipper({
      url: 'u',
      send: (_u, body) => sent.push(body),
      maxPerMinute: 3,
    });
    for (let index = 0; index < 10; index += 1) shipper.add(entry(`m${String(index)}`));
    shipper.flush();
    const total = sent.reduce(
      (sum, body) => sum + (JSON.parse(body) as { entries: unknown[] }).entries.length,
      0,
    );
    expect(total).toBe(3);
  });
});

describe('toWireEntry', () => {
  it('matches the strict server schema: lower-case level, allowed fields, flat scalar details', () => {
    const wire = toWireEntry(
      entry('Save failed', {
        level: 'ERROR',
        userId: 'usr_1',
        role: 'STUDENT',
        statusCode: 500,
        durationMs: 12,
        errorType: 'TypeError',
        attemptId: 'att_1',
        operation: 'exam.answer.save',
        details: { context: { answers: 3, nested: { deep: 'x' } }, error: { name: 'Error' } },
      }),
    );
    expect(wire.level).toBe('error');
    expect(Object.keys(wire).sort()).toEqual(
      [
        'attemptId',
        'correlationId',
        'details',
        'level',
        'message',
        'operation',
        'timestamp',
      ].sort(),
    );
    expect(wire.details).toMatchObject({
      statusCode: 500,
      durationMs: 12,
      errorType: 'TypeError',
      'context.answers': 3,
      'context.nested.deep': 'x',
      'error.name': 'Error',
    });
    for (const value of Object.values(wire.details ?? {})) {
      expect(['string', 'number', 'boolean', 'object']).toContain(typeof value);
    }
  });
});
