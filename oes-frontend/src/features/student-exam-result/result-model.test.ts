import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type SectionAnalysis } from '@/types/exam-evaluation';

import {
  barWidth,
  comparisonBars,
  formatMarks,
  formatNumber,
  formatPercent,
  formatPublishedDate,
  formatSigned,
  rankCards,
  rankOfText,
  rankText,
  resultFailure,
  scorecardErrorText,
} from './result-model';

const SECTION: SectionAnalysis = {
  sectionId: 'section-1',
  name: 'Mathematical Ability',
  maxMarks: 50,
  marksObtained: 42,
  percentage: 84,
  correctCount: 21,
  incorrectCount: 2,
  unansweredCount: 2,
  averageScore: 31.5,
  topperScore: 50,
  differenceFromAverage: 10.5,
  differenceFromTopper: -8,
};

describe('result model', () => {
  it('formats marks and percentages consistently, with signed differences', () => {
    expect(formatNumber(52.5)).toBe('52.5');
    expect(formatNumber(91.4286)).toBe('91.43');
    expect(formatMarks(276, 350)).toBe('276 / 350');
    expect(formatPercent(78.86)).toBe('78.86%');
    expect(formatSigned(10.5)).toBe('+10.5');
    expect(formatSigned(-8)).toBe('-8');
    expect(formatSigned(0)).toBe('0');
  });

  it('formats the publication date and never guesses an unreadable one', () => {
    expect(formatPublishedDate('2026-11-15T10:00:00Z')).toBe('15 November 2026');
    expect(formatPublishedDate(null)).toBe('—');
    expect(formatPublishedDate('not a date')).toBe('—');
  });

  it('builds the three rank cards in a fixed order, "Not ranked" when absent', () => {
    const cards = rankCards({
      totalMarks: 350,
      marksObtained: 276,
      percentage: 78.86,
      percentile: null,
      overallRank: 42,
      categoryRank: null,
      schoolRank: 3,
      totals: { overall: 1200, category: null, school: null },
      outcome: 'PASS',
      status: 'QUALIFIED',
      publishedAt: null,
      evaluationVersion: 1,
    });
    expect(cards.map((card) => card.key)).toEqual(['overall', 'category', 'school']);
    expect(rankText(cards[0]!)).toBe('#42');
    expect(rankOfText(cards[0]!)).toBe('of 1200');
    expect(rankText(cards[1]!)).toBe('Not ranked');
    expect(rankOfText(cards[2]!)).toBeNull();
  });

  it('draws comparison bars on the section maximum, and none without aggregates', () => {
    expect(comparisonBars(SECTION).map((bar) => [bar.key, bar.width])).toEqual([
      ['you', '84%'],
      ['average', '63%'],
      ['topper', '100%'],
    ]);
    expect(comparisonBars({ ...SECTION, averageScore: null })).toEqual([]);
    expect(barWidth(70, 50)).toBe('100%');
    expect(barWidth(-3)).toBe('0%');
    expect(barWidth(5, 0)).toBe('0%');
  });

  it('classifies failures by code and kind', () => {
    const conflict = (code: string) => new ApiError('conflict', { status: 409, code });
    expect(resultFailure(conflict('RESULT_NOT_PUBLISHED'))).toBe('NOT_PUBLISHED');
    expect(resultFailure(conflict('ATTEMPT_NOT_ACTIVE'))).toBe('IN_PROGRESS');
    expect(resultFailure(new ApiError('notFound', { status: 404 }))).toBe('NOT_FOUND');
    expect(resultFailure(new ApiError('unauthorized', { status: 401 }))).toBe('SIGNED_OUT');
    expect(resultFailure(new ApiError('forbidden', { status: 403 }))).toBe('FORBIDDEN');
    expect(resultFailure(new ApiError('server', { status: 500 }))).toBe('OTHER');
    expect(scorecardErrorText(new ApiError('network'))).toMatch(/connection/);
  });
});
