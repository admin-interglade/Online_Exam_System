import { describe, expect, it } from 'vitest';

import { buildSchoolDrillDown } from './drill-down';
import { countActiveFilters, NO_FILTERS, readFilters } from './use-school-dashboard-filters';

const LEVEL = '11111111-1111-4111-8111-111111111111';

describe('school dashboard filters from the URL', () => {
  it('reads valid filters', () => {
    const filters = readFilters(
      new URLSearchParams(`from=2026-01-01&to=2026-01-31&grade=10&examLevelId=${LEVEL}`),
    );
    expect(filters).toEqual({
      range: { from: '2026-01-01', to: '2026-01-31' },
      grade: 10,
      categoryId: null,
      examLevelId: LEVEL,
      examId: null,
    });
    expect(countActiveFilters(filters)).toBe(3);
  });

  it('ignores malformed values and never reads a school id', () => {
    const filters = readFilters(
      new URLSearchParams('from=2026-02-01&to=2026-01-01&grade=13&categoryId=x&schoolId=abc'),
    );
    expect(filters).toEqual(NO_FILTERS);
    expect(filters).not.toHaveProperty('schoolId');
    expect(readFilters(new URLSearchParams('grade=9.5')).grade).toBeNull();
  });
});

describe('school dashboard drill-down links', () => {
  it('is null while the destination page does not exist', () => {
    expect(buildSchoolDrillDown(null, { grade: '10' })).toBeNull();
  });

  it('carries the filters and fills in the id', () => {
    expect(
      buildSchoolDrillDown('/app/school/exams/:id/results', {
        id: 'exam 1',
        grade: '10',
        categoryId: undefined,
      }),
    ).toBe('/app/school/exams/exam%201/results?grade=10');
    expect(buildSchoolDrillDown('/app/school/students', {})).toBe('/app/school/students');
  });
});
