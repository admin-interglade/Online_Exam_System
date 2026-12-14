import { describe, expect, it } from 'vitest';

import { EXAM_HISTORY_CONTENT } from './exam-history-content';

const BANNED = /\b(fail(s|ed|ing|ure|ures)?|poor(ly)?|weak(ness|nesses|er|est)?|bad|worst)\b/i;

function collect(value: unknown, path: string, found: [string, string][]): void {
  if (typeof value === 'string') found.push([path, value]);
  else if (typeof value === 'function') {
    const text: unknown = (value as (...args: unknown[]) => unknown)(1);
    if (typeof text === 'string') found.push([`${path}(1)`, text]);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) collect(child, `${path}.${key}`, found);
  }
}

describe('exam history copy', () => {
  const found: [string, string][] = [];
  collect(EXAM_HISTORY_CONTENT, 'EXAM_HISTORY_CONTENT', found);

  it('has copy to scan', () => {
    expect(found.length).toBeGreaterThan(20);
  });

  it.each(found)('%s keeps a supportive tone', (_path, text) => {
    expect(text).not.toMatch(BANNED);
  });
});
