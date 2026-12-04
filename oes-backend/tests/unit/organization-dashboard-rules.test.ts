import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { AppError } from '../../src/common/errors/app-error.js';
import {
  funnelStages,
  participation,
  requireOrganizationScope,
  trendBuckets,
  trendGranularity,
} from '../../src/modules/organization-dashboard/organization-dashboard.rules.js';

const principal = (tenant: { organizationId: string; schoolId: string | null } | null) => ({
  userId: 'u',
  sessionId: 's',
  roles: [ROLES.ORGANIZATION_ADMIN],
  permissions: [],
  tenant,
  expiresAt: new Date(),
});

describe('organization dashboard rules', () => {
  it('takes the organization from the session only', () => {
    expect(requireOrganizationScope(principal({ organizationId: 'o', schoolId: null }))).toEqual({
      organizationId: 'o',
    });
    expect(() => requireOrganizationScope(principal(null))).toThrow(AppError);
  });

  it('gives each funnel stage its conversion and names the denominator', () => {
    const stages = funnelStages({ registered: 200, paid: 150, appeared: 120, qualified: 30 });
    expect(stages.map((stage) => stage.count)).toEqual([200, 150, 120, 30]);
    expect(stages[0]).toMatchObject({
      stage: 'REGISTERED',
      fromPrevious: null,
      fromRegistered: null,
    });
    expect(stages[2]?.fromPrevious).toEqual({
      denominatorStage: 'PAID',
      denominator: 150,
      rate: 80,
    });
    expect(stages[3]?.fromRegistered).toEqual({
      denominatorStage: 'REGISTERED',
      denominator: 200,
      rate: 15,
    });
  });

  it('never shows a rate without a denominator as 0 %', () => {
    const stages = funnelStages({ registered: 0, paid: 0, appeared: 0, qualified: 0 });
    expect(stages.slice(1).every((stage) => stage.fromPrevious?.rate === null)).toBe(true);
    expect(
      participation({ registered: 0, appeared: 0, resultsPublished: 0, passed: 0 }),
    ).toMatchObject({ participationRate: null, passRate: null });
  });

  it('derives absent, failed and pending results from the counts', () => {
    expect(participation({ registered: 10, appeared: 8, resultsPublished: 6, passed: 4 })).toEqual({
      registered: 10,
      appeared: 8,
      resultsPublished: 6,
      passed: 4,
      absent: 2,
      failed: 2,
      resultsPending: 2,
      participationRate: 80,
      passRate: 66.7,
    });
  });

  it('shows short ranges per day and longer ones per ISO week, gaps included', () => {
    expect(trendGranularity(62)).toBe('DAY');
    expect(trendGranularity(63)).toBe('WEEK');
    expect(trendBuckets({ from: '2026-12-01', to: '2026-12-03' }, 'DAY')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ]);
    // 2026-12-02 is a Wednesday: the first week starts on Monday 2026-11-30.
    expect(trendBuckets({ from: '2026-12-02', to: '2026-12-15' }, 'WEEK')).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
    ]);
  });
});
