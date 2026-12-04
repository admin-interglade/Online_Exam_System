import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type SchoolDashboardFilters } from '@/types/school-admin-dashboard';

import {
  parseSchoolOverview,
  parseSchoolPerformance,
  parseSchoolRanking,
  parseSchoolStudents,
} from './school-admin-dashboard-parsers';
import { widgetParams } from './school-admin-dashboard-service';

const AT = '2026-12-04T06:00:00.000Z';
const PERIOD = { from: '2025-12-05', to: '2026-12-04' };

const overview = {
  generatedAt: AT,
  school: { id: 'school-1', code: null, name: 'Green Hill School', city: null },
  timeZone: 'Asia/Kolkata',
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  widgets: {
    students: { available: true, reason: null, filters: ['grade', 'categoryId', 'future'] },
    bulkUploads: { available: false, reason: 'NOT_IMPLEMENTED', filters: [] },
    somethingNew: { available: true, reason: null, filters: [] },
  },
  filterOptions: { grades: [9, 10], categories: [], examLevels: [], exams: [] },
};

const counts = {
  registered: 3,
  attended: 2,
  attendanceRate: 66.7,
  resultsPublished: 0,
  passed: 0,
  passRate: null,
};

const performance = {
  generatedAt: AT,
  timeZone: 'Asia/Kolkata',
  range: PERIOD,
  totals: { exams: 1, ...counts },
  byExam: [],
  byLevel: [],
};

const expectShapeError = (run: () => unknown) => {
  expect(run).toThrow(ApiError);
};

describe('school admin dashboard parsers', () => {
  it('reads the overview, keeping known widgets and filters only', () => {
    const parsed = parseSchoolOverview({ data: overview });
    expect(parsed.school).toEqual({
      id: 'school-1',
      code: null,
      name: 'Green Hill School',
      city: null,
    });
    expect(parsed.widgets.students?.filters).toEqual(['grade', 'categoryId']);
    expect(parsed.widgets.bulkUploads?.available).toBe(false);
    expect(Object.keys(parsed.widgets)).toEqual(['students', 'bulkUploads']);
    expect(parsed.filterOptions.grades).toEqual([9, 10]);
  });

  it('rejects malformed counts instead of showing zero', () => {
    expectShapeError(() =>
      parseSchoolStudents({
        data: {
          generatedAt: AT,
          total: '250',
          byAccountStatus: [],
          byGrade: [],
          byCategory: [],
          pendingCategoryReview: 0,
        },
      }),
    );
    expectShapeError(() => parseSchoolOverview({ data: { ...overview, maxRangeDays: -1 } }));
    expectShapeError(() => parseSchoolOverview({}));
  });

  it('accepts null rates ("nothing to divide by") but not out-of-range ones', () => {
    expect(parseSchoolPerformance({ data: performance }).totals.passRate).toBeNull();
    expectShapeError(() =>
      parseSchoolPerformance({
        data: { ...performance, totals: { ...performance.totals, attendanceRate: 120 } },
      }),
    );
  });

  it('reads the ranking and rejects unknown statuses', () => {
    const ranking = {
      generatedAt: AT,
      timeZone: 'Asia/Kolkata',
      range: PERIOD,
      criteria: {
        metric: 'AVERAGE_BEST_PERCENTAGE',
        description: 'Mean.',
        minimumResults: 5,
        tieRule: 'SHARED_RANK',
      },
      school: { status: 'RANKED', rank: 5, averagePercentage: 71, results: 40, passRate: 80 },
      rankedSchools: 40,
      participatingSchools: 42,
      organizationAveragePercentage: null,
    };
    expect(parseSchoolRanking({ data: ranking }).school.rank).toBe(5);
    expectShapeError(() =>
      parseSchoolRanking({ data: { ...ranking, school: { ...ranking.school, status: 'TOP' } } }),
    );
  });
});

describe('widgetParams', () => {
  const filters: SchoolDashboardFilters = {
    range: { from: '2026-01-01', to: '2026-01-31' },
    grade: 10,
    categoryId: 'cat',
    examLevelId: 'level',
    examId: 'exam',
  };

  it('sends only the filters a widget supports', () => {
    expect(widgetParams(filters, ['grade', 'categoryId'])).toEqual({
      grade: 10,
      categoryId: 'cat',
    });
    expect(widgetParams(filters, ['period', 'examId'], { limit: 5 })).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
      examId: 'exam',
      limit: 5,
    });
    expect(widgetParams(filters, [])).toEqual({});
  });

  it('omits unset filters so the default period and cache key are shared', () => {
    const none: SchoolDashboardFilters = {
      range: null,
      grade: null,
      categoryId: null,
      examLevelId: null,
      examId: null,
    };
    expect(widgetParams(none, ['period', 'grade', 'categoryId', 'examLevelId', 'examId'])).toEqual(
      {},
    );
  });
});
