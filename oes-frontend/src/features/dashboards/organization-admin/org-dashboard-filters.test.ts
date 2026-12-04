import { describe, expect, it } from 'vitest';

import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';

import {
  countActiveOrgFilters,
  NO_ORG_FILTERS,
  orgDashboardPath,
  readOrgFilters,
  schoolDashboardPath,
} from './use-org-dashboard-filters';

const SCHOOL = '11111111-1111-4111-8111-111111111111';
const LEVEL = '22222222-2222-4222-8222-222222222222';
const EXAM = '33333333-3333-4333-8333-333333333333';

describe('organization dashboard filters from the URL', () => {
  it('reads valid filters', () => {
    const filters = readOrgFilters(
      new URLSearchParams(`from=2026-01-01&to=2026-01-31&schoolId=${SCHOOL}&examLevelId=${LEVEL}`),
    );
    expect(filters).toEqual({
      range: { from: '2026-01-01', to: '2026-01-31' },
      schoolId: SCHOOL,
      categoryId: null,
      examLevelId: LEVEL,
      examId: null,
    });
    expect(countActiveOrgFilters(filters)).toBe(3);
  });

  it('ignores malformed values and never reads an organization id', () => {
    const filters = readOrgFilters(
      new URLSearchParams('from=2026-02-01&to=2026-01-01&schoolId=abc&organizationId=x'),
    );
    expect(filters).toEqual(NO_ORG_FILTERS);
    expect(filters).not.toHaveProperty('organizationId');
    expect(countActiveOrgFilters(filters)).toBe(0);
  });
});

describe('organization dashboard links', () => {
  const filters = {
    range: { from: '2026-01-01', to: '2026-03-31' },
    schoolId: SCHOOL,
    categoryId: null,
    examLevelId: LEVEL,
    examId: null,
  };

  it('drills down to a school with the other filters, and comes back with all of them', () => {
    expect(schoolDashboardPath(SCHOOL, filters)).toBe(
      `/app/organization-admin/schools/${SCHOOL}?from=2026-01-01&to=2026-03-31&examLevelId=${LEVEL}`,
    );
    expect(orgDashboardPath(filters)).toBe(
      `/app/organization-admin?from=2026-01-01&to=2026-03-31&schoolId=${SCHOOL}&examLevelId=${LEVEL}`,
    );
    expect(orgDashboardPath(NO_ORG_FILTERS)).toBe('/app/organization-admin');
  });
});

describe('widget parameters', () => {
  it('sends only the filters a widget supports, and only those that are set', () => {
    const filters = { ...NO_ORG_FILTERS, schoolId: SCHOOL, examId: EXAM };
    expect(orgWidgetParams(filters, ['schoolId', 'categoryId'])).toEqual({ schoolId: SCHOOL });
    expect(orgWidgetParams(filters, ['period', 'examId'], { metric: 'performance' })).toEqual({
      examId: EXAM,
      metric: 'performance',
    });
  });
});
