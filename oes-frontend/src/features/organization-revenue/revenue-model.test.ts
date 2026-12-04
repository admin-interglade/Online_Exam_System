import { describe, expect, it } from 'vitest';

import { revenueParams } from '@/services/organization-revenue/organization-revenue-service';

import {
  countActiveFilters,
  NO_FILTERS,
  readFilters,
  readSectionState,
  validateRange,
  writeFilters,
} from './revenue-model';

const SCHOOL = '11111111-1111-4111-8111-111111111111';

describe('revenue URL model', () => {
  it('reads valid filters and ignores malformed ones', () => {
    const filters = readFilters(
      new URLSearchParams(
        `from=2026-11-01&to=2026-11-30&currency=INR&purpose=ALL&schoolId=${SCHOOL}&categoryId=UNASSIGNED&method=upi&organizationId=x`,
      ),
    );
    expect(filters).toEqual({
      range: { from: '2026-11-01', to: '2026-11-30' },
      currency: 'INR',
      purpose: 'ALL',
      schoolId: SCHOOL,
      categoryId: 'UNASSIGNED',
      method: 'upi',
    });
    expect(countActiveFilters(filters)).toBe(6);
    expect(
      readFilters(
        new URLSearchParams('from=2026-11-30&to=2026-11-01&currency=inr&schoolId=1&purpose=TAX'),
      ),
    ).toEqual(NO_FILTERS);
  });

  it('sends only the filters that are set, never an organization id', () => {
    expect(revenueParams({ ...NO_FILTERS, schoolId: SCHOOL })).toEqual({ schoolId: SCHOOL });
    expect(revenueParams(NO_FILTERS, { period: 'week' })).toEqual({ period: 'week' });
  });

  it('returns the transaction table to page 1 when filters change, keeping section state', () => {
    const next = writeFilters(new URLSearchParams('txPage=4&groupBy=week&method=card'), {
      ...NO_FILTERS,
      currency: 'USD',
    });
    expect(next.get('txPage')).toBeNull();
    expect(next.get('groupBy')).toBe('week');
    expect(next.get('method')).toBeNull();
    expect(next.get('currency')).toBe('USD');
  });

  it('validates the period before any request', () => {
    expect(validateRange(null, null, 366)).toBeNull();
    expect(validateRange('2026-11-01', null, 366)).toMatch(/both/);
    expect(validateRange('2026-11-30', '2026-11-01', 366)).toMatch(/before/);
    expect(validateRange('2025-01-01', '2026-11-30', 366)).toMatch(/366/);
    expect(validateRange('2026-01-01', '2026-12-31', 366)).toBeNull();
  });

  it('reads section state with safe defaults', () => {
    expect(readSectionState(new URLSearchParams('groupBy=cycle&txPage=-2&txSort=email'))).toEqual({
      groupBy: 'day',
      schoolSort: '-gross',
      txStatus: null,
      txSort: '-transactionDate',
      txPage: 1,
    });
    expect(
      readSectionState(new URLSearchParams('groupBy=month&txStatus=FAILED&txPage=3')).txPage,
    ).toBe(3);
  });
});
