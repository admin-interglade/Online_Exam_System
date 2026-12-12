import { describe, expect, it } from 'vitest';

import { PLAN_CONTENT } from './improvement-plan-content';

const BANNED = /\b(fail(s|ed|ing|ure)?|poor(ly)?|weak(ness|nesses|er|est)?)\b/i;

/** Every string in the content, calling its text functions with sample values. */
function collect(value: unknown, path: string, found: [string, string][]): void {
  if (typeof value === 'string') found.push([path, value]);
  else if (typeof value === 'function') {
    for (const sample of [0, 1, 2, 55]) {
      const text: unknown = (value as (...args: unknown[]) => unknown)(
        sample === 55 ? 'Topic' : sample,
        sample,
      );
      if (typeof text === 'string') found.push([`${path}(${String(sample)})`, text]);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) collect(child, `${path}.${key}`, found);
  }
}

describe('improvement plan copy', () => {
  const found: [string, string][] = [];
  collect(PLAN_CONTENT, 'PLAN_CONTENT', found);

  it('has copy to scan', () => {
    expect(found.length).toBeGreaterThan(50);
  });

  it.each(found)('%s keeps a supportive tone', (_path, text) => {
    expect(text).not.toMatch(BANNED);
  });

  it('the scanner catches the banned words', () => {
    for (const word of ['You failed', 'poor result', 'weak topics', 'Weakness']) {
      expect(BANNED.test(word)).toBe(true);
    }
  });
});
