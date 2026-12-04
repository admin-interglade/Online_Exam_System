import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseOptions,
  parseRankings,
  parseSectionPerformance,
  parseShareResult,
} from './school-performance-parsers';

const SCHOOL = { id: 's1', code: null, name: 'Green', isActive: true };
const PERIOD = { from: '2025-12-05', to: '2026-12-04' };
const FIGURES = {
  registered: 9,
  appeared: 8,
  absent: 1,
  participationRate: 88.9,
  results: 7,
  passed: 7,
  failed: 0,
  passRate: 100,
  averageScore: 72.86,
  qualifiers: 6,
};
const rank = (value: number | null) => ({
  rank: value === null ? null : 1,
  status: value === null ? 'NO_DATA' : 'RANKED',
  value,
  sampleSize: 7,
  minimumSample: 5,
  rankedSchools: 3,
});
const DETAIL = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  filters: { period: PERIOD, categoryId: null, examLevelId: null, examId: null },
  school: SCHOOL,
  figures: FIGURES,
  ranks: {
    AVERAGE_SCORE: rank(72.86),
    PASS_RATE: rank(100),
    QUALIFIERS: rank(6),
    PARTICIPATION: rank(null),
  },
  qualifiersByLevel: [],
  organization: { averageScore: 66.67, passRate: 85, participationRate: null },
  exams: [],
  sections: null,
  sectionsUnavailableReason: 'SELECT_ONE_EXAM',
};

describe('school performance parsers', () => {
  it('reads options and reports the exam cycle as unavailable', () => {
    const options = parseOptions({
      data: {
        timeZone: 'Asia/Kolkata',
        today: '2026-12-04',
        defaultPeriod: PERIOD,
        maxRangeDays: 366,
        metrics: [{ metric: 'PASS_RATE', label: 'Pass', definition: 'd', minimumSample: 5 }],
        schools: [SCHOOL],
        categories: [],
        examLevels: [{ id: 'l1', name: 'Level 1', sequence: 1, isActive: true }],
        exams: [],
        compare: { min: 2, max: 10 },
        filters: { examCycle: { available: false, reason: 'NOT_IMPLEMENTED' } },
      },
    });
    expect(options.examCycleAvailable).toBe(false);
    expect(options.metrics[0]?.minimumSample).toBe(5);
  });

  it('keeps null figures as null (no data), not 0', () => {
    const rankings = parseRankings({
      data: {
        generatedAt: '2026-12-04T10:00:00.000Z',
        metric: { metric: 'AVERAGE_SCORE', label: 'Average', definition: 'd' },
        filters: DETAIL.filters,
        rankedSchools: 0,
        participatingSchools: 1,
        items: [
          {
            rank: null,
            status: 'INSUFFICIENT_DATA',
            school: SCHOOL,
            value: null,
            sampleSize: 0,
            minimumSample: 5,
            figures: { ...FIGURES, averageScore: null, passRate: null },
          },
        ],
        page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
      },
    });
    expect(rankings.items[0]?.value).toBeNull();
    expect(rankings.items[0]?.figures.averageScore).toBeNull();
  });

  it('reads heatmap cells with null and 0 apart', () => {
    const heatmap = parseSectionPerformance({
      data: {
        generatedAt: '2026-12-04T10:00:00.000Z',
        exam: {
          id: 'e1',
          code: 'E1',
          title: 'Exam',
          startsAt: null,
          level: { id: 'l1', name: 'Level 1' },
          category: { id: 'c1', name: 'Juniors' },
        },
        sections: ['Algebra', 'Geometry'],
        scale: { min: 0, max: 100, unit: 'PERCENT' },
        organization: { whole: { average: 50, students: 4 }, cells: [] },
        schools: [
          {
            school: SCHOOL,
            whole: { average: 50, students: 4 },
            cells: [
              { section: 'Algebra', average: 0, students: 4 },
              { section: 'Geometry', average: null, students: 0 },
            ],
          },
        ],
      },
    });
    expect(heatmap.schools[0]?.cells.map((cell) => cell.average)).toEqual([0, null]);
  });

  it('rejects malformed figures instead of defaulting them', () => {
    expect(() =>
      parseShareResult({
        data: {
          replayed: false,
          share: {
            id: 'x',
            school: { id: 's1', name: 'Green' },
            sharedAt: '2026-12-04T10:00:00.000Z',
            sharedBy: { id: null, name: null },
            filters: {},
            message: null,
            recipients: [],
            report: { ...DETAIL, figures: { ...FIGURES, passRate: 140 } },
          },
        },
      }),
    ).toThrow(ApiError);
  });
});
