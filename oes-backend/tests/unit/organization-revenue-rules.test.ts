import { describe, expect, it } from 'vitest';

import {
  addMoney,
  bucketsFor,
  bucketStart,
  defaultPeriod,
  fromMinor,
  money,
  statusGroup,
  subtractMoney,
  toMinor,
  unavailable,
} from '../../src/modules/organization-revenue/organization-revenue.rules.js';

describe('revenue money helpers', () => {
  it('converts decimal strings exactly, rounding half up beyond two places', () => {
    expect(toMinor('1500.00')).toBe(150_000n);
    expect(toMinor('0.1')).toBe(10n);
    expect(toMinor('7')).toBe(700n);
    expect(toMinor('2.345')).toBe(235n);
    expect(toMinor('2.344')).toBe(234n);
    expect(toMinor('-3.50')).toBe(-350n);
    expect(fromMinor(-5n)).toBe('-0.05');
    expect(money(null)).toBe('0.00');
    expect(() => toMinor('1,000')).toThrow();
  });

  it('adds and subtracts without floating-point drift', () => {
    expect(addMoney('0.10', '0.20')).toBe('0.30');
    expect(addMoney(...Array.from({ length: 10 }, () => '0.10'))).toBe('1.00');
    expect(addMoney()).toBe('0.00');
    expect(subtractMoney('100.00', '250.50')).toBe('-150.50');
    expect(subtractMoney('99999999999.99', '0.01')).toBe('99999999999.98');
  });
});

describe('revenue periods', () => {
  it('defaults to the 30 days ending today in the organization time zone', () => {
    // 2026-12-04 20:00 UTC is already 2026-12-05 in Asia/Kolkata.
    expect(defaultPeriod(new Date('2026-12-04T20:00:00Z'), 'Asia/Kolkata')).toEqual({
      from: '2026-11-06',
      to: '2026-12-05',
    });
  });

  it('starts weeks on Monday and months on the 1st', () => {
    expect(bucketStart('2026-11-01', 'week')).toBe('2026-10-26'); // a Sunday
    expect(bucketStart('2026-11-02', 'week')).toBe('2026-11-02'); // a Monday
    expect(bucketStart('2026-11-30', 'month')).toBe('2026-11-01');
    expect(bucketStart('2026-11-30', 'day')).toBe('2026-11-30');
  });

  it('lists every bucket touching the range, clamped to it', () => {
    expect(bucketsFor({ from: '2026-01-30', to: '2026-03-02' }, 'month')).toEqual([
      { key: '2026-01-01', from: '2026-01-30', to: '2026-01-31' },
      { key: '2026-02-01', from: '2026-02-01', to: '2026-02-28' },
      { key: '2026-03-01', from: '2026-03-01', to: '2026-03-02' },
    ]);
    expect(bucketsFor({ from: '2026-12-30', to: '2027-01-02' }, 'day').map((b) => b.key)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(bucketsFor({ from: '2026-11-01', to: '2026-11-03' }, 'week')).toEqual([
      { key: '2026-10-26', from: '2026-11-01', to: '2026-11-01' },
      { key: '2026-11-02', from: '2026-11-02', to: '2026-11-03' },
    ]);
  });
});

describe('revenue statuses and availability', () => {
  it('puts every payment status in exactly one group', () => {
    expect(statusGroup('REFUNDED')).toBe('COLLECTED');
    expect(statusGroup('PARTIALLY_REFUNDED')).toBe('COLLECTED');
    expect(statusGroup('CREATED')).toBe('PENDING');
    expect(statusGroup('CANCELLED')).toBe('FAILED');
  });

  it('describes unavailable figures instead of returning zero', () => {
    expect(unavailable('NO_TAX_DATA')).toMatchObject({ available: false, reason: 'NO_TAX_DATA' });
  });
});
