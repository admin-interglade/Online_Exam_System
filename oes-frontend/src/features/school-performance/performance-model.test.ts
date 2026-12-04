import { describe, expect, it } from 'vitest';

import {
  countActiveFilters,
  exportRequest,
  formatMetric,
  heatLevel,
  NO_FILTERS,
  readState,
  selectionProblem,
  validatePeriod,
  writeState,
} from './performance-model';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const EXAM = '33333333-3333-4333-8333-333333333333';
const COMPARE = { min: 2, max: 10 };

describe('URL state', () => {
  it('reads defaults from an empty URL and writes them as nothing', () => {
    const state = readState(new URLSearchParams());
    expect(state).toEqual({
      view: 'rankings',
      filters: NO_FILTERS,
      metric: 'AVERAGE_SCORE',
      page: 1,
      pageSize: 20,
      schoolIds: [],
    });
    expect(writeState(state).toString()).toBe('');
  });

  it('round-trips every choice', () => {
    const query = `view=compare&from=2026-01-01&to=2026-06-30&examId=${EXAM}&metric=PASS_RATE&page=2&pageSize=50&schools=${A}%2C${B}`;
    const state = readState(new URLSearchParams(query));
    expect(state.filters.examId).toBe(EXAM);
    expect(state.schoolIds).toEqual([A, B]);
    expect(writeState(state).toString()).toBe(query);
  });

  it('drops malformed values instead of sending them', () => {
    const state = readState(
      new URLSearchParams(
        `view=nope&metric=POPULARITY&examId=1;drop&from=2026-02-01&to=2026-01-01&page=-3&pageSize=7&schools=x,${A},${A}`,
      ),
    );
    expect(state.view).toBe('rankings');
    expect(state.metric).toBe('AVERAGE_SCORE');
    expect(state.filters).toEqual(NO_FILTERS);
    expect(state.page).toBe(1);
    expect(state.pageSize).toBe(20);
    expect(state.schoolIds).toEqual([A]);
  });

  it('counts a period as one filter', () => {
    expect(countActiveFilters({ ...NO_FILTERS, from: '2026-01-01', to: '2026-01-31' })).toBe(1);
    expect(countActiveFilters({ ...NO_FILTERS, examId: EXAM, categoryId: A })).toBe(2);
  });
});

describe('validation', () => {
  it('checks the drafted period', () => {
    expect(validatePeriod(NO_FILTERS, 366)).toBeNull();
    expect(validatePeriod({ ...NO_FILTERS, from: '2026-01-01' }, 366)).toMatch(/both/);
    expect(validatePeriod({ ...NO_FILTERS, from: '2026-02-01', to: '2026-01-01' }, 366)).toMatch(
      /before/,
    );
    expect(validatePeriod({ ...NO_FILTERS, from: '2024-01-01', to: '2026-01-01' }, 366)).toMatch(
      /366/,
    );
  });

  it('needs 2–10 schools to compare', () => {
    expect(selectionProblem(1, COMPARE)).toMatch(/at least 2/);
    expect(selectionProblem(11, COMPARE)).toMatch(/at most 10/);
    expect(selectionProblem(2, COMPARE)).toBeNull();
  });
});

describe('formatting', () => {
  it('shows no data as a dash, never 0', () => {
    expect(formatMetric('AVERAGE_SCORE', null)).toBe('—');
    expect(formatMetric('AVERAGE_SCORE', 0)).toBe('0%');
    expect(formatMetric('QUALIFIERS', 1200)).toBe('1,200');
  });

  it('bands heat levels and keeps no data apart', () => {
    expect(heatLevel(null)).toBe('none');
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(59.9)).toBe(2);
    expect(heatLevel(100)).toBe(4);
  });
});

describe('exportRequest', () => {
  const state = readState(new URLSearchParams(`metric=QUALIFIERS&examId=${EXAM}&categoryId=${A}`));

  it('sends the ranking filters and metric', () => {
    expect(exportRequest('RANKING', 'CSV', state, COMPARE)).toEqual({
      request: {
        reportType: 'RANKING',
        format: 'CSV',
        filters: { categoryId: A, examId: EXAM, metric: 'QUALIFIERS' },
      },
    });
  });

  it('needs the compared schools for a comparison', () => {
    expect(exportRequest('COMPARISON', 'XLSX', state, COMPARE)).toHaveProperty('problem');
    const chosen = { ...state, schoolIds: [A, B] };
    expect(exportRequest('COMPARISON', 'XLSX', chosen, COMPARE)).toEqual({
      request: {
        reportType: 'COMPARISON',
        format: 'XLSX',
        filters: { categoryId: A, examId: EXAM, schoolIds: [A, B] },
      },
    });
  });

  it('sends only the exam and category for the heatmap, and needs an exam', () => {
    expect(exportRequest('HEATMAP', 'CSV', state, COMPARE)).toEqual({
      request: { reportType: 'HEATMAP', format: 'CSV', filters: { examId: EXAM, categoryId: A } },
    });
    expect(
      exportRequest('HEATMAP', 'CSV', readState(new URLSearchParams()), COMPARE),
    ).toHaveProperty('problem');
  });
});
