import { describe, expect, it } from 'vitest';

import { exportRequest, reportFilters } from '@/services/school-results/school-results-service';
import { type SchoolResultsFilters } from '@/types/school-results';

import { formatDifference, formatPercent } from './labels';
import {
  countActiveFilters,
  DEFAULT_SORT,
  readState,
  validateDraft,
  writeState,
} from './results-model';

const EXAM = '33333333-3333-4333-8333-333333333333';

const FILTERS: SchoolResultsFilters = {
  examId: EXAM,
  examLevelId: null,
  grade: 10,
  from: '2026-10-01',
  to: '2026-10-31',
  resultStatus: 'PASS',
  qualificationStatus: 'QUALIFIED',
};

describe('results URL state', () => {
  it('reads valid values and ignores malformed ones (never a school id)', () => {
    const state = readState(
      new URLSearchParams(
        `view=qualified&examId=${EXAM}&grade=10&from=2026-10-01&to=2026-10-31&resultStatus=PASS&page=3&pageSize=50&sort=-score&schoolId=x`,
      ),
    );
    expect(state).toEqual({
      view: 'qualified',
      filters: { ...FILTERS, qualificationStatus: null },
      page: 3,
      pageSize: 50,
      sort: [{ field: 'score', direction: 'desc' }],
    });
    expect(state.filters).not.toHaveProperty('schoolId');

    const bad = readState(
      new URLSearchParams(
        'view=x&examId=1&grade=13&from=2026-02-01&to=2026-01-01&page=0&pageSize=7&sort=email',
      ),
    );
    expect(bad.view).toBe('results');
    expect(countActiveFilters(bad.filters)).toBe(0);
    expect(bad).toMatchObject({ page: 1, pageSize: 20, sort: DEFAULT_SORT });
  });

  it('writes short URLs that read back the same', () => {
    const state = readState(new URLSearchParams(''));
    expect(writeState(state).toString()).toBe('');
    const full = { ...state, view: 'sections' as const, filters: FILTERS, page: 2 };
    expect(readState(writeState(full))).toEqual(full);
  });

  it('validates the date range before applying', () => {
    expect(validateDraft({ ...FILTERS, to: null })).toMatch(/both/);
    expect(validateDraft({ ...FILTERS, from: '2026-11-01' })).toMatch(/before/);
    expect(validateDraft(FILTERS)).toBeNull();
  });
});

describe('report parameters', () => {
  it('sends each report only the filters it accepts', () => {
    expect(reportFilters('SECTION_PERFORMANCE', FILTERS)).toEqual({ examId: EXAM, grade: 10 });
    expect(reportFilters('QUALIFIED_STUDENTS', FILTERS)).toEqual({
      examId: EXAM,
      grade: 10,
      qualificationStatus: 'QUALIFIED',
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(
      exportRequest('RESULTS', 'XLSX', FILTERS, [{ field: 'score', direction: 'desc' }]),
    ).toEqual({
      reportType: 'RESULTS',
      format: 'XLSX',
      filters: {
        examId: EXAM,
        grade: 10,
        resultStatus: 'PASS',
        qualificationStatus: 'QUALIFIED',
        from: '2026-10-01',
        to: '2026-10-31',
      },
      sort: '-score',
    });
  });

  it('formats missing figures as a dash, never zero', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatDifference(null)).toBe('—');
    expect(formatDifference(-2)).toBe('−2');
    expect(formatDifference(6)).toBe('+6');
  });
});
