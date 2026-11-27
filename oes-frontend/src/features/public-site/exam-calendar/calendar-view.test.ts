import { describe, expect, it } from 'vitest';

import { type PublicExamSchedule } from '@/types/public-site';

import { applyFilters, DEFAULT_FILTERS, getFilterOptions, groupByMonth } from './calendar-view';

function schedule(overrides: Partial<PublicExamSchedule>): PublicExamSchedule {
  return {
    id: 'x',
    name: 'Exam',
    level: { id: 'l1', name: 'Level 1' },
    categories: [],
    examStartsAt: '2027-01-10T10:00:00Z',
    examEndsAt: '2027-01-10T17:00:00Z',
    registrationOpensAt: null,
    registrationClosesAt: '2026-12-20T23:59:00Z',
    timeZone: 'UTC',
    status: 'upcoming',
    canRegister: false,
    ...overrides,
  };
}

const SCHEDULES = [
  schedule({
    id: 'feb',
    examStartsAt: '2027-02-01T10:00:00Z',
    level: { id: 'l2', name: 'Level 2' },
    categories: [{ id: 'c2', name: 'B' }],
  }),
  schedule({ id: 'jan-b', examStartsAt: '2027-01-20T10:00:00Z' }),
  schedule({
    id: 'jan-a',
    examStartsAt: '2027-01-05T10:00:00Z',
    categories: [{ id: 'c1', name: 'A' }],
  }),
];

const ids = (list: PublicExamSchedule[]) => list.map((item) => item.id);

describe('calendar view', () => {
  it('sorts chronologically in either direction', () => {
    expect(ids(applyFilters(SCHEDULES, DEFAULT_FILTERS))).toEqual(['jan-a', 'jan-b', 'feb']);
    expect(ids(applyFilters(SCHEDULES, { ...DEFAULT_FILTERS, sort: 'latest' }))).toEqual([
      'feb',
      'jan-b',
      'jan-a',
    ]);
  });

  it('filters by level, and by category while keeping exams open to every category', () => {
    expect(ids(applyFilters(SCHEDULES, { ...DEFAULT_FILTERS, levelId: 'l2' }))).toEqual(['feb']);
    expect(ids(applyFilters(SCHEDULES, { ...DEFAULT_FILTERS, categoryId: 'c1' }))).toEqual([
      'jan-a',
      'jan-b',
    ]);
  });

  it('builds filter options from the published data', () => {
    const options = getFilterOptions(SCHEDULES);
    expect(options.levels.map((option) => option.label)).toEqual(['Level 1', 'Level 2']);
    expect(options.categories.map((option) => option.value)).toEqual(['c2', 'c1']);
  });

  it('groups by the month the exam starts in', () => {
    const groups = groupByMonth(applyFilters(SCHEDULES, DEFAULT_FILTERS), 'en-US');
    expect(groups.map((group) => [group.label, group.schedules.length])).toEqual([
      ['January 2027', 2],
      ['February 2027', 1],
    ]);
  });
});
