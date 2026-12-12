import { describe, expect, it } from 'vitest';

import {
  bandMessage,
  canMarkDone,
  clampPercent,
  formatScore,
  practiceAction,
  progressBand,
  seriesByTopic,
} from './progress-model';

describe('progress bands', () => {
  it.each([
    [0, 'start'],
    [1, 'early'],
    [39, 'early'],
    [40, 'mid'],
    [79, 'mid'],
    [80, 'high'],
    [100, 'high'],
    [Number.NaN, 'start'],
    [250, 'high'],
  ] as const)('puts %s in the %s band', (value, band) => {
    expect(progressBand(value)).toBe(band);
  });

  it('has encouraging text for each band', () => {
    expect(bandMessage(0)).toMatch(/ready/i);
    expect(bandMessage(95)).toMatch(/nearly there/i);
  });
});

describe('clampPercent and formatScore', () => {
  it('rounds and limits to 0..100', () => {
    expect(clampPercent(-5)).toBe(0);
    expect(clampPercent(66.6)).toBe(67);
    expect(clampPercent(140)).toBe(100);
  });

  it('shows a score with at most one decimal', () => {
    expect(formatScore(48.25)).toBe('48.3%');
    expect(formatScore(70)).toBe('70%');
  });
});

describe('canMarkDone', () => {
  const progress = (state: 'NOT_STARTED' | 'STARTED' | 'COMPLETED', viewed: boolean) => ({
    state,
    viewed,
    completed: state === 'COMPLETED',
    progressPercentage: 0,
  });

  it('needs an opened material in the active plan', () => {
    expect(canMarkDone(progress('NOT_STARTED', false), 'ACTIVE')).toBe(false);
    expect(canMarkDone(progress('NOT_STARTED', true), 'ACTIVE')).toBe(true);
    expect(canMarkDone(progress('STARTED', false), 'ACTIVE')).toBe(true);
    expect(canMarkDone(progress('STARTED', true), 'SUPERSEDED')).toBe(false);
  });

  it('is off once completed', () => {
    expect(canMarkDone(progress('COMPLETED', true), 'ACTIVE')).toBe(false);
  });
});

describe('practiceAction', () => {
  it('maps the status to Start, Continue and Practice again', () => {
    expect(practiceAction({ status: 'RECOMMENDED' })).toBe('start');
    expect(practiceAction({ status: 'IN_PROGRESS' })).toBe('continue');
    expect(practiceAction({ status: 'COMPLETED' })).toBe('again');
  });
});

describe('seriesByTopic', () => {
  it('groups points by topic in first-seen order', () => {
    const series = seriesByTopic([
      { date: '2026-12-01T00:00:00Z', topic: 'A', topicId: 'a', score: 40, practiceTestId: 'p1' },
      { date: '2026-12-02T00:00:00Z', topic: 'B', topicId: null, score: 50, practiceTestId: 'p2' },
      { date: '2026-12-03T00:00:00Z', topic: 'A', topicId: 'a', score: 60, practiceTestId: 'p3' },
    ]);
    expect(series.map((entry) => entry.topic)).toEqual(['A', 'B']);
    expect(series[0]?.points.map((point) => point.value)).toEqual([40, 60]);
    expect(new Set(series[0]?.points.map((point) => point.key)).size).toBe(2);
  });

  it('is empty without history', () => {
    expect(seriesByTopic([])).toEqual([]);
  });
});
