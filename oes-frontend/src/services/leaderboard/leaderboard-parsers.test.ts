import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseLeaderboard,
  parseLeaderboardRules,
  parseLeaderboardStatus,
} from './leaderboard-parsers';

const BOARD = {
  filters: {
    examCycleId: '2026-27',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    scope: 'OVERALL',
    categoryId: null,
    schoolId: null,
    regionId: null,
  },
  ranking: [
    {
      rank: 1,
      studentName: 'Te*** Pa***',
      schoolName: 'School A',
      score: 342.5,
      percentage: 97.71,
      isCurrentStudent: false,
    },
  ],
  pagination: { page: 1, pageSize: 20, totalItems: 2500, totalPages: 125 },
  studentPosition: {
    rank: 1842,
    score: 201,
    percentage: 57.43,
    percentile: 26.4,
    totalRanked: 2500,
    isInsideCurrentPage: false,
  },
  rankingVersion: 3,
  publishedAt: '2026-12-01T10:00:00Z',
  privacy: { displayNameMode: 'MASKED', showSchool: true },
};

const wrap = (data: unknown) => ({ data });

describe('leaderboard parsers', () => {
  it('reads a leaderboard page with decimals and the student position', () => {
    const board = parseLeaderboard(wrap(BOARD));
    expect(board.ranking[0]).toEqual(BOARD.ranking[0]);
    expect(board.studentPosition?.rank).toBe(1842);
    expect(board.pagination.totalPages).toBe(125);
  });

  it('keeps a missing position as null', () => {
    expect(parseLeaderboard(wrap({ ...BOARD, studentPosition: null })).studentPosition).toBeNull();
  });

  it('rejects a broken rank or an unknown scope instead of guessing', () => {
    const brokenRank = { ...BOARD, ranking: [{ ...BOARD.ranking[0], rank: 0 }] };
    expect(() => parseLeaderboard(wrap(brokenRank))).toThrow(ApiError);
    const brokenScope = { ...BOARD, filters: { ...BOARD.filters, scope: 'GLOBAL' } };
    expect(() => parseLeaderboard(wrap(brokenScope))).toThrow(ApiError);
  });

  it('reads rules in priority order', () => {
    const rules = parseLeaderboardRules(
      wrap({
        examId: 'exam-1',
        level: 'LEVEL_1',
        levelName: 'Level 1',
        ruleVersion: 2,
        isDefault: false,
        rules: [
          { field: 'TIME_TAKEN', direction: 'ASC', priority: 2, sectionPosition: null },
          { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1, sectionPosition: null },
        ],
        finalTieBreaker: 'STUDENT_ID',
        updatedAt: null,
      }),
    );
    expect(rules.rules.map((rule) => rule.field)).toEqual(['TOTAL_SCORE', 'TIME_TAKEN']);
  });

  it('reads a status with a failed calculation', () => {
    const status = parseLeaderboardStatus(
      wrap({
        examId: 'exam-1',
        examCycle: '2026-27',
        level: 'LEVEL_1',
        levelName: 'Level 1',
        exams: [{ examId: 'exam-1', title: 'Olympiad' }],
        eligibleResults: 10,
        latest: {
          rankingVersion: 2,
          status: 'FAILED',
          processedStudents: 0,
          ruleVersion: 0,
          startedAt: '2026-12-01T10:00:00Z',
          completedAt: '2026-12-01T10:00:05Z',
          publishedAt: null,
          error: { code: 'CALCULATION_FAILED', message: 'The ranking calculation failed.' },
        },
        published: null,
        canCalculate: true,
        canPublish: false,
        resultsChangedSinceCalculation: false,
        blockers: ['Calculate the rankings first.'],
      }),
    );
    expect(status.latest?.error?.code).toBe('CALCULATION_FAILED');
  });
});
