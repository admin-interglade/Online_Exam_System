import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseOrgOverview,
  parseOrgRegistrations,
  parseOrgTopSchools,
} from './organization-dashboard-parsers';

const AT = '2026-12-04T06:00:00.000Z';
const PERIOD = { from: '2025-12-05', to: '2026-12-04' };
const stamp = { generatedAt: AT, timeZone: 'Asia/Kolkata', range: PERIOD };

const overview = {
  generatedAt: AT,
  organization: { id: 'org-1', code: 'ORG', name: 'Org One' },
  timeZone: 'Asia/Kolkata',
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  widgets: {
    summary: { available: true, reason: null, filters: ['schoolId', 'categoryId', 'future'] },
    somethingNew: { available: true, reason: null, filters: [] },
  },
  filters: { examCycle: { available: false, reason: 'NOT_IMPLEMENTED' } },
  filterOptions: {
    schools: [{ id: 's1', code: null, name: 'Green', isActive: true }],
    categories: [],
    examLevels: [],
    exams: [],
  },
};

const stage = (name: string, value: number, from: object | null) => ({
  stage: name,
  count: value,
  fromPrevious: from,
  fromRegistered: from,
});

describe('organization dashboard parsers', () => {
  it('keeps known widgets and filters, and the exam-cycle availability', () => {
    const parsed = parseOrgOverview({ data: overview });
    expect(Object.keys(parsed.widgets)).toEqual(['summary']);
    expect(parsed.widgets.summary?.filters).toEqual(['schoolId', 'categoryId']);
    expect(parsed.filters.examCycle).toEqual({ available: false, reason: 'NOT_IMPLEMENTED' });
    expect(parsed.filterOptions.schools[0]?.code).toBeNull();
  });

  it('keeps a null conversion rate as null, never 0', () => {
    const parsed = parseOrgRegistrations({
      data: {
        ...stamp,
        funnel: [
          stage('REGISTERED', 0, null),
          stage('PAID', 0, { denominatorStage: 'REGISTERED', denominator: 0, rate: null }),
        ],
        trend: { granularity: 'WEEK', points: [] },
      },
    });
    expect(parsed.funnel[1]?.fromPrevious?.rate).toBeNull();
  });

  it('rejects a missing count or an out-of-range rate instead of showing a number', () => {
    expect(() =>
      parseOrgRegistrations({
        data: {
          ...stamp,
          funnel: [{ stage: 'REGISTERED' }],
          trend: { granularity: 'DAY', points: [] },
        },
      }),
    ).toThrow(ApiError);
    expect(() =>
      parseOrgTopSchools({
        data: {
          ...stamp,
          criteria: {
            metric: 'performance',
            description: 'x',
            minimum: { field: 'results', value: 5 },
            tieRule: 'SHARED_RANK',
            displayOrder: 'x',
          },
          rankedSchools: 1,
          participatingSchools: 1,
          organizationAveragePercentage: 140,
          items: [],
        },
      }),
    ).toThrow(ApiError);
  });
});
