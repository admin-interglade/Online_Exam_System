import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { RAW_MATERIAL, RAW_PLAN, RAW_TOPIC } from './fixtures';
import {
  parseActivityProgress,
  parseImprovementPlan,
  parsePlanHistory,
  parsePlanProgress,
  parsePracticeStart,
  parseProgressHistory,
  parseRefresh,
  readNotAvailableReason,
} from './improvement-plan-parsers';

const wrap = (data: unknown) => ({ data });

describe('parseImprovementPlan', () => {
  it('reads a complete plan view', () => {
    const plan = parseImprovementPlan(wrap(RAW_PLAN));
    expect(plan.planId).toBe('plan-1');
    expect(plan.priorityTopics[0]).toMatchObject({
      topicName: 'Problem Solving',
      currentScore: null,
    });
    expect(plan.recommendedMaterials[0]?.progress.state).toBe('NOT_STARTED');
    expect(plan.practiceTests[0]?.bestScore).toBeNull();
    expect(plan.reattempt.nextExamStartsAt).toBe('2027-01-10T09:00:00Z');
  });

  it('accepts topics without a library match and a missing unmappedTopics', () => {
    const { unmappedTopics: _drop, ...rest } = RAW_PLAN;
    const plan = parseImprovementPlan(
      wrap({ ...rest, priorityTopics: [{ ...RAW_TOPIC, topicId: null, sectionId: null }] }),
    );
    expect(plan.priorityTopics[0]?.topicId).toBeNull();
    expect(plan.unmappedTopics).toEqual([]);
  });

  it.each([
    ['no envelope', RAW_PLAN],
    ['an unknown status', wrap({ ...RAW_PLAN, status: 'PAUSED' })],
    ['a missing plan id', wrap({ ...RAW_PLAN, planId: '' })],
    ['a non-numeric score', wrap({ ...RAW_PLAN, overallScore: '48' })],
    [
      'an unknown material type',
      wrap({ ...RAW_PLAN, recommendedMaterials: [{ ...RAW_MATERIAL, type: 'ZIP' }] }),
    ],
    [
      'an unknown priority',
      wrap({ ...RAW_PLAN, priorityTopics: [{ ...RAW_TOPIC, priority: 'LOW' }] }),
    ],
    ['topics that are not a list', wrap({ ...RAW_PLAN, priorityTopics: {} })],
    [
      'a material with no progress',
      wrap({ ...RAW_PLAN, recommendedMaterials: [{ ...RAW_MATERIAL, progress: null }] }),
    ],
  ])('rejects %s as an ApiError', (_name, payload) => {
    expect(() => parseImprovementPlan(payload)).toThrow(ApiError);
  });
});

describe('parseRefresh', () => {
  it('reads the plan view and the refreshed flag', () => {
    expect(parseRefresh(wrap({ ...RAW_PLAN, refreshed: false })).refreshed).toBe(false);
    expect(parseRefresh(wrap(RAW_PLAN)).refreshed).toBe(true);
  });

  it('rejects a refreshed flag that is not a boolean', () => {
    expect(() => parseRefresh(wrap({ ...RAW_PLAN, refreshed: 'no' }))).toThrow(ApiError);
  });
});

describe('plan history, progress and score history', () => {
  it('reads the plan list', () => {
    const [first] = parsePlanHistory(
      wrap([
        {
          planId: 'plan-1',
          version: 2,
          status: 'SUPERSEDED',
          sourceAttemptId: 'a-1',
          sourceExam: { id: 'e-1', title: 'Level 1' },
          generatedAt: '2026-12-01T00:00:00Z',
          overallScore: 40,
          overallProgress: 100,
        },
      ]),
    );
    expect(first).toMatchObject({ version: 2, status: 'SUPERSEDED' });
    expect(() => parsePlanHistory(wrap({}))).toThrow(ApiError);
  });

  it('reads progress and allows null scores before any practice', () => {
    const progress = parsePlanProgress(
      wrap({
        practice: {
          testsCompleted: 0,
          latestScore: null,
          bestScore: null,
          averageScore: null,
          improvement: null,
        },
        materials: { viewed: 1, completed: 0, totalRecommended: 3 },
        topics: [],
        overall: { materials: 0, practice: 0, topicImprovement: 0, overall: 0 },
      }),
    );
    expect(progress.practice.improvement).toBeNull();
    expect(progress.materials.totalRecommended).toBe(3);
    expect(() => parsePlanProgress(wrap({ practice: {}, materials: {}, overall: {} }))).toThrow(
      ApiError,
    );
  });

  it('reads score history points', () => {
    const [point] = parseProgressHistory(
      wrap([
        {
          date: '2026-12-10',
          topic: 'Problem Solving',
          topicId: null,
          score: 60,
          practiceTestId: 'p-1',
        },
      ]),
    );
    expect(point).toMatchObject({ score: 60, topicId: null });
    expect(() =>
      parseProgressHistory(wrap([{ date: '2026-12-10', topic: 'X', score: 'a' }])),
    ).toThrow(ApiError);
  });
});

describe('parsePracticeStart and parseActivityProgress', () => {
  it('reads the attempt to continue in the practice runner', () => {
    expect(
      parsePracticeStart(
        wrap({
          attemptId: 'att-1',
          practiceTestId: 'p-1',
          questionCount: 10,
          durationMinutes: 15,
          resumed: true,
          startedAt: '2026-12-12T09:00:00Z',
        }),
      ).attemptId,
    ).toBe('att-1');
    expect(() => parsePracticeStart(wrap({ practiceTestId: 'p-1' }))).toThrow(ApiError);
  });

  it('reads the progress bare or wrapped', () => {
    const progress = { state: 'COMPLETED', viewed: true, completed: true, progressPercentage: 100 };
    expect(parseActivityProgress(wrap(progress)).completed).toBe(true);
    expect(parseActivityProgress(wrap({ progress })).state).toBe('COMPLETED');
    expect(() => parseActivityProgress(wrap({ state: 'DONE' }))).toThrow(ApiError);
  });
});

describe('readNotAvailableReason', () => {
  it('reads a known reason at the top level or in details', () => {
    expect(readNotAvailableReason({ reason: 'QUALIFIED' })).toBe('QUALIFIED');
    expect(readNotAvailableReason({ details: { reason: 'NOT_PUBLISHED' } })).toBe('NOT_PUBLISHED');
  });

  it('answers null for an unknown or missing reason', () => {
    expect(readNotAvailableReason({ reason: 'SOMETHING_NEW' })).toBeNull();
    expect(readNotAvailableReason(undefined)).toBeNull();
  });
});
