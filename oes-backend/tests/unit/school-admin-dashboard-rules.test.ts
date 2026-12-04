import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { AppError } from '../../src/common/errors/app-error.js';
import type { Principal } from '../../src/common/security/principal.js';
import {
  DEFAULT_PERIOD_DAYS,
  defaultPeriod,
  MIN_RANKING_RESULTS,
  rankingStatus,
  rate,
  requireSchoolScope,
  resolveSchoolPeriod,
  toPercentage,
} from '../../src/modules/school-admin-dashboard/school-admin-dashboard.rules.js';

const KOLKATA = 'Asia/Kolkata';

function principal(tenant: Principal['tenant']): Principal {
  return {
    userId: randomUUID(),
    sessionId: randomUUID(),
    roles: [ROLES.SCHOOL_ADMIN],
    permissions: ['school-admin-dashboard:view'],
    tenant,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

function errorOf(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('expected an AppError');
}

describe('school admin dashboard: school scope', () => {
  it('takes the school from the session tenant', () => {
    const organizationId = randomUUID();
    const schoolId = randomUUID();
    expect(requireSchoolScope(principal({ organizationId, schoolId }))).toEqual({
      organizationId,
      schoolId,
    });
  });

  it('refuses principals without a school (403, never "all schools")', () => {
    for (const tenant of [null, { organizationId: randomUUID(), schoolId: null }]) {
      expect(errorOf(() => requireSchoolScope(principal(tenant))).code).toBe('FORBIDDEN');
    }
  });
});

describe('school admin dashboard: reporting period', () => {
  it('defaults to the last 365 days ending today in the organization time zone', () => {
    // 2026-12-03 20:00 UTC is already 2026-12-04 in Kolkata.
    const now = new Date('2026-12-03T20:00:00Z');
    expect(defaultPeriod(now, KOLKATA)).toEqual({ from: '2025-12-05', to: '2026-12-04' });
    expect(DEFAULT_PERIOD_DAYS).toBe(365);
    expect(resolveSchoolPeriod({}, now, KOLKATA)).toEqual(defaultPeriod(now, KOLKATA));
  });

  it('accepts an explicit range and validates it like the Portal Admin dashboard', () => {
    const now = new Date('2026-12-03T06:00:00Z');
    expect(resolveSchoolPeriod({ from: '2026-01-01', to: '2026-01-31' }, now, KOLKATA)).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
    });
    for (const query of [
      { from: '2026-01-01' },
      { to: '2026-01-01' },
      { from: '2026-02-01', to: '2026-01-01' },
      { from: '2024-01-01', to: '2026-01-01' },
    ]) {
      expect(errorOf(() => resolveSchoolPeriod(query, now, KOLKATA)).code).toBe(
        'VALIDATION_FAILED',
      );
    }
  });
});

describe('school admin dashboard: rates', () => {
  it('returns a percentage with one decimal', () => {
    expect(rate(4, 5)).toBe(80);
    expect(rate(5, 6)).toBe(83.3);
    expect(rate(2, 3)).toBe(66.7);
    expect(rate(6, 7)).toBe(85.7);
    expect(rate(0, 4)).toBe(0);
    expect(rate(3, 3)).toBe(100);
  });

  it('returns null, not 0, when there is nothing to divide by', () => {
    expect(rate(0, 0)).toBeNull();
  });

  it('reads PostgreSQL numerics as two-decimal numbers', () => {
    expect(toPercentage('68.5454')).toBe(68.55);
    expect(toPercentage('71.00')).toBe(71);
    expect(toPercentage(null)).toBeNull();
    expect(toPercentage(undefined)).toBeNull();
    expect(toPercentage('not a number')).toBeNull();
  });
});

describe('school admin dashboard: ranking status', () => {
  it('ranks only schools with enough results', () => {
    expect(MIN_RANKING_RESULTS).toBe(5);
    expect(rankingStatus(0, null)).toBe('NO_RESULTS');
    expect(rankingStatus(MIN_RANKING_RESULTS - 1, null)).toBe('TOO_FEW_RESULTS');
    expect(rankingStatus(MIN_RANKING_RESULTS, 3)).toBe('RANKED');
    expect(rankingStatus(MIN_RANKING_RESULTS, null)).toBe('TOO_FEW_RESULTS');
  });
});
