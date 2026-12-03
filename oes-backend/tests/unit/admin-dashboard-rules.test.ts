import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/common/errors/app-error.js';
import { PAYMENT_STATUS_GROUPS } from '../../src/modules/admin-dashboard/index.js';
import {
  currentPeriods,
  daysInPeriod,
  MAX_PERIOD_DAYS,
  resolvePeriod,
} from '../../src/modules/admin-dashboard/reporting-period.js';

const KOLKATA = 'Asia/Kolkata';

function validationIssue(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('VALIDATION_FAILED');
    return appError.details?.[0];
  }
  throw new Error('expected a validation error');
}

describe('admin dashboard reporting periods', () => {
  it('counts today and a Monday-to-today week in the organization time zone', () => {
    // Wednesday 2026-12-02 20:00 UTC is already Thursday 2026-12-03 01:30 in Kolkata.
    const now = new Date('2026-12-02T20:00:00Z');
    expect(currentPeriods(now, KOLKATA)).toEqual({
      today: { from: '2026-12-03', to: '2026-12-03' },
      currentWeek: { from: '2026-11-30', to: '2026-12-03' },
    });
    expect(currentPeriods(now, 'UTC').today.from).toBe('2026-12-02');
  });

  it('starts the week on Monday, also on a Sunday and on a Monday', () => {
    expect(currentPeriods(new Date('2026-12-06T12:00:00Z'), 'UTC').currentWeek).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
    });
    expect(currentPeriods(new Date('2026-11-30T12:00:00Z'), 'UTC').currentWeek).toEqual({
      from: '2026-11-30',
      to: '2026-11-30',
    });
  });

  it('defaults to the current week and accepts a same-day or full-year range', () => {
    const now = new Date('2026-12-03T06:00:00Z');
    expect(resolvePeriod({}, now, KOLKATA)).toEqual({ from: '2026-11-30', to: '2026-12-03' });
    expect(resolvePeriod({ from: '2026-01-15', to: '2026-01-15' }, now, KOLKATA)).toEqual({
      from: '2026-01-15',
      to: '2026-01-15',
    });
    expect(daysInPeriod({ from: '2024-01-01', to: '2024-12-31' })).toBe(MAX_PERIOD_DAYS);
    expect(() =>
      resolvePeriod({ from: '2024-01-01', to: '2024-12-31' }, now, KOLKATA),
    ).not.toThrow();
  });

  it('rejects half a range, a reversed range and a range longer than a year', () => {
    const now = new Date('2026-12-03T06:00:00Z');
    expect(validationIssue(() => resolvePeriod({ from: '2026-12-01' }, now, KOLKATA))).toEqual({
      field: 'to',
      issue: 'give both from and to, or neither',
    });
    expect(validationIssue(() => resolvePeriod({ to: '2026-12-01' }, now, KOLKATA))?.field).toBe(
      'from',
    );
    expect(
      validationIssue(() => resolvePeriod({ from: '2026-12-02', to: '2026-12-01' }, now, KOLKATA)),
    ).toEqual({ field: 'to', issue: 'must not be earlier than from' });
    expect(
      validationIssue(() => resolvePeriod({ from: '2025-01-01', to: '2026-01-02' }, now, KOLKATA))
        ?.issue,
    ).toContain('366');
  });
});

describe('admin dashboard payment groups', () => {
  it('puts every payment status of the schema in exactly one group', () => {
    // ck_payments_status, migration 202612020010.
    expect(Object.keys(PAYMENT_STATUS_GROUPS).sort()).toEqual(
      [
        'CANCELLED',
        'CREATED',
        'FAILED',
        'PARTIALLY_REFUNDED',
        'PENDING',
        'REFUNDED',
        'SUCCEEDED',
      ].sort(),
    );
    expect(PAYMENT_STATUS_GROUPS.SUCCEEDED).toBe('PAID');
    expect(PAYMENT_STATUS_GROUPS.PENDING).toBe('PENDING');
    expect(PAYMENT_STATUS_GROUPS.CREATED).toBe('PENDING');
  });
});
