import { describe, expect, it } from 'vitest';

import {
  decideVersion,
  sameAnswer,
  type StoredAnswerState,
} from '../../src/modules/exam-runner/exam-runner.rules.js';
import {
  DEFAULT_RESUME_POLICY,
  KNOWN_SETTINGS,
  resumePolicySchema,
} from '../../src/modules/system-settings/index.js';

const state = (overrides: Partial<StoredAnswerState> = {}): StoredAnswerState => ({
  answerVersion: 2,
  clientVersion: 3,
  optionIds: ['opt-a'],
  text: null,
  answered: true,
  updatedAt: null,
  ...overrides,
});
const choice = (id: string) => ({ optionIds: [id], text: null, numeric: null });

describe('answer versions', () => {
  it('accepts anything without a version or without a stored version', () => {
    expect(decideVersion(null, choice('opt-b'), state())).toBe('ACCEPT');
    expect(decideVersion(1, choice('opt-b'), undefined)).toBe('ACCEPT');
    expect(decideVersion(1, choice('opt-b'), state({ clientVersion: null }))).toBe('ACCEPT');
  });

  it('accepts a higher version, repeats the same one and rejects the rest', () => {
    expect(decideVersion(4, choice('opt-b'), state())).toBe('ACCEPT');
    expect(decideVersion(3, choice('opt-a'), state())).toBe('DUPLICATE');
    expect(decideVersion(3, choice('opt-b'), state())).toBe('STALE');
    expect(decideVersion(2, choice('opt-a'), state())).toBe('STALE');
  });

  it('compares cleared and typed answers', () => {
    expect(sameAnswer(null, state({ answered: false, optionIds: null }))).toBe(true);
    expect(sameAnswer(null, state())).toBe(false);
    expect(
      sameAnswer(
        { optionIds: null, text: '12.5', numeric: 12.5 },
        state({ optionIds: null, text: '12.5' }),
      ),
    ).toBe(true);
  });
});

describe('resume policy', () => {
  it('completes a partial policy with the defaults', () => {
    expect(resumePolicySchema.parse({})).toEqual(DEFAULT_RESUME_POLICY);
    expect(resumePolicySchema.parse({ maxResumes: 0 })).toMatchObject({ maxResumes: 0, enabled: true });
  });

  it('rejects out of range values, an offline pause and unknown fields', () => {
    for (const bad of [
      { maxResumes: 21 },
      { maxResumes: -1 },
      { timerContinuesWhileOffline: false },
      { extra: true },
    ]) {
      expect(resumePolicySchema.safeParse(bad).success).toBe(false);
    }
  });

  it('is a known organization setting', () => {
    expect(KNOWN_SETTINGS.has('exams.resume-policy')).toBe(true);
  });
});
