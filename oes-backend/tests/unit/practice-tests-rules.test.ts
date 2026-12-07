import { describe, expect, it } from 'vitest';

import {
  type ConfigRow,
  effectiveDailyLimit,
  isNumericCorrect,
  isoInTimeZone,
  limitState,
  parseNumeric,
  scorePercentage,
  secondsLeft,
  testShape,
} from '../../src/modules/practice-tests/practice-tests.rules.js';
import {
  answerBodySchema,
  createAttemptBodySchema,
} from '../../src/modules/practice-tests/practice-tests.schemas.js';

const config = (overrides: Partial<ConfigRow> = {}): ConfigRow => ({
  daily_limit: null,
  limit_enabled: true,
  total_questions: null,
  time_per_question_seconds: null,
  duration_seconds: null,
  proctoring_enabled: false,
  is_active: true,
  ...overrides,
});

describe('practice limit', () => {
  it('uses the default limit unless the category override is on and has a value', () => {
    expect(effectiveDailyLimit(10, undefined)).toBe(10);
    expect(effectiveDailyLimit(10, config())).toBe(10);
    expect(effectiveDailyLimit(10, config({ daily_limit: 5 }))).toBe(5);
    expect(effectiveDailyLimit(10, config({ daily_limit: 5, limit_enabled: false }))).toBe(10);
    // Zero is a real limit: no practice tests for the category.
    expect(effectiveDailyLimit(10, config({ daily_limit: 0 }))).toBe(0);
  });

  it('reports the allowance', () => {
    expect(limitState(2, 5)).toEqual({
      dailyLimit: 5,
      attemptsUsedToday: 2,
      remainingAttempts: 3,
      limitReached: false,
    });
    expect(limitState(5, 5).limitReached).toBe(true);
    expect(limitState(7, 5).remainingAttempts).toBe(0);
    expect(limitState(0, 0).limitReached).toBe(true);
  });
});

describe('test shape', () => {
  it('defaults to 30 questions at 15 seconds, proctoring off', () => {
    expect(testShape(undefined)).toEqual({
      totalQuestions: 30,
      timePerQuestionSeconds: 15,
      durationSeconds: 450,
      proctoringEnabled: false,
    });
  });
  it('follows an active category configuration, and ignores an inactive one', () => {
    const own = config({ total_questions: 10, time_per_question_seconds: 20 });
    expect(testShape(own)).toMatchObject({ totalQuestions: 10, durationSeconds: 200 });
    expect(testShape(config({ ...own, duration_seconds: 90 })).durationSeconds).toBe(90);
    expect(testShape(config({ ...own, is_active: false })).totalQuestions).toBe(30);
  });
});

describe('answers and scoring', () => {
  it('reads typed numbers', () => {
    expect(parseNumeric('12')).toBe(12);
    expect(parseNumeric('-7')).toBe(-7);
    expect(parseNumeric('0.25')).toBe(0.25);
    expect(parseNumeric('1/2')).toBe(0.5);
    expect(parseNumeric('1/0')).toBeNull();
    expect(parseNumeric('abc')).toBeNull();
    expect(parseNumeric('')).toBeNull();
  });
  it('compares with the key', () => {
    expect(isNumericCorrect({ value: 0.5 }, parseNumeric('2/4') ?? NaN)).toBe(true);
    expect(isNumericCorrect({ value: 0.5 }, 0.51)).toBe(false);
    expect(isNumericCorrect({ value: 10, tolerance: 0.5 }, 10.4)).toBe(true);
  });
  it('scores over all questions', () => {
    expect(scorePercentage(20, 30)).toBe(66.67);
    expect(scorePercentage(0, 0)).toBe(0);
  });
  it('never reports negative time', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    expect(secondsLeft(new Date('2026-12-07T10:00:30.2Z'), now)).toBe(31);
    expect(secondsLeft(new Date('2026-12-07T09:00:00Z'), now)).toBe(0);
    expect(secondsLeft(null, now)).toBe(0);
  });
});

describe('reset time', () => {
  it('is written in the organization time zone with its offset', () => {
    expect(isoInTimeZone(new Date('2026-10-29T18:30:00Z'), 'Asia/Kolkata')).toBe(
      '2026-10-30T00:00:00+05:30',
    );
    expect(isoInTimeZone(new Date('2026-10-30T00:00:00Z'), 'UTC')).toBe(
      '2026-10-30T00:00:00+00:00',
    );
    expect(isoInTimeZone(new Date('2026-07-01T04:00:00Z'), 'America/New_York')).toBe(
      '2026-07-01T00:00:00-04:00',
    );
  });
});

describe('request bodies', () => {
  it('accepts only PRACTICE and no sections', () => {
    expect(
      createAttemptBodySchema.safeParse({ testType: 'PRACTICE', categoryId: null, sectionId: null })
        .success,
    ).toBe(true);
    expect(createAttemptBodySchema.safeParse({ testType: 'EXAM' }).success).toBe(false);
    expect(
      createAttemptBodySchema.safeParse({ testType: 'PRACTICE', sectionId: 'S1' }).success,
    ).toBe(false);
    expect(createAttemptBodySchema.safeParse({ testType: 'PRACTICE', userId: 'x' }).success).toBe(
      false,
    );
  });
  it('validates an answer', () => {
    const id = '3f2b8f0e-6f5e-4c53-9a3c-0f6a6a1d2b11';
    expect(
      answerBodySchema.safeParse({ questionId: id, action: 'ANSWER', selectedOptionId: id })
        .success,
    ).toBe(true);
    expect(
      answerBodySchema.safeParse({ questionId: id, action: 'SKIP', selectedOptionId: null })
        .success,
    ).toBe(true);
    expect(answerBodySchema.safeParse({ questionId: id, action: 'MAYBE' }).success).toBe(false);
    expect(answerBodySchema.safeParse({ questionId: 'Q101', action: 'SKIP' }).success).toBe(false);
  });
});
