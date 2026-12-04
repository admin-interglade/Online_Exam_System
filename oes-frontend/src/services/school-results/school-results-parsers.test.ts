import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { parseExports, parseResultsPage, parseSectionPerformance } from './school-results-parsers';

const LEVEL = { id: 'level-1', code: 'L1', name: 'Level 1', sequence: 1 };
const ROW = {
  studentId: 'student-1',
  studentName: 'Rahul Sharma',
  grade: 10,
  exam: { id: 'exam-1', code: 'MOCK', title: 'Mock Examination' },
  examLevel: LEVEL,
  examDate: '2026-10-25',
  score: { marksObtained: 85, totalMarks: 100, percentage: 85 },
  resultStatus: 'PASS',
  qualificationStatus: 'QUALIFIED',
  nextEligibleLevel: { ...LEVEL, id: 'level-2', sequence: 2, name: 'Level 2' },
  publishedAt: '2026-10-30T10:00:00.000Z',
};
const PAGE = { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 };

describe('school results parsers', () => {
  it('reads a results page, keeping a null score for unpublished results', () => {
    const parsed = parseResultsPage({
      data: { items: [ROW, { ...ROW, score: null, resultStatus: 'PENDING' }], page: PAGE },
    });
    expect(parsed.items[0]?.nextEligibleLevel?.name).toBe('Level 2');
    expect(parsed.items[1]?.score).toBeNull();
  });

  it('rejects unknown statuses and out-of-range scores instead of guessing', () => {
    expect(() =>
      parseResultsPage({ data: { items: [{ ...ROW, resultStatus: 'TOP' }], page: PAGE } }),
    ).toThrow(ApiError);
    expect(() =>
      parseResultsPage({
        data: { items: [{ ...ROW, score: { ...ROW.score, percentage: 120 } }], page: PAGE },
      }),
    ).toThrow(ApiError);
  });

  it('keeps null averages ("no data") in section performance', () => {
    const line = {
      schoolAverage: 75,
      overallAverage: null,
      difference: null,
      schoolStudents: 2,
      overallStudents: 0,
      comparison: 'TOO_FEW_RESULTS',
    };
    const parsed = parseSectionPerformance({
      data: {
        exam: { id: 'exam-1', code: 'MOCK', title: 'Mock', examDate: null, level: LEVEL },
        grade: null,
        unit: 'PERCENTAGE',
        totals: line,
        sections: [{ sectionName: 'Science', ...line }],
        minimumComparisonResults: 5,
      },
    });
    expect(parsed.sections[0]).toMatchObject({ sectionName: 'Science', overallAverage: null });
  });

  it('reads exports with their errors', () => {
    const [item] = parseExports({
      data: [
        {
          id: 'export-1',
          reportType: 'RESULTS',
          format: 'PDF',
          status: 'FAILED',
          filters: {},
          rowCount: 12000,
          fileName: null,
          sizeBytes: null,
          requestedAt: '2026-12-04T06:00:00.000Z',
          completedAt: '2026-12-04T06:00:01.000Z',
          expiresAt: null,
          error: { code: 'TOO_MANY_ROWS', message: 'Narrow the filters.' },
          downloadAvailable: false,
        },
      ],
    });
    expect(item).toMatchObject({ status: 'FAILED', error: { code: 'TOO_MANY_ROWS' } });
    expect(() => parseExports({ data: [{ id: 'x' }] })).toThrow(ApiError);
  });
});
