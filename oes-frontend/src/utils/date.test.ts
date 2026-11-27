import { describe, expect, it } from 'vitest';

import {
  addMonths,
  formatDisplayDate,
  getCalendarWeeks,
  getDateFormatPattern,
  isDateInRange,
  parseDisplayDate,
  parseIsoDate,
  toIsoDate,
} from './date';

describe('date utils', () => {
  it('round-trips ISO dates and rejects impossible days', () => {
    expect(toIsoDate(parseIsoDate('2026-02-28')!)).toBe('2026-02-28');
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-2-3')).toBeNull();
  });

  it('formats and parses in the locale order', () => {
    expect(getDateFormatPattern('en-US')).toBe('MM/DD/YYYY');
    expect(formatDisplayDate('2026-03-09', 'en-US')).toBe('03/09/2026');
    expect(parseDisplayDate('3/9/2026', 'en-US')).toBe('2026-03-09');
    expect(parseDisplayDate('09.03.2026', 'de-DE')).toBe('2026-03-09');
    expect(parseDisplayDate('13/40/2026', 'en-US')).toBeNull();
    expect(parseDisplayDate('03/09', 'en-US')).toBeNull();
  });

  it('checks inclusive ranges', () => {
    expect(isDateInRange('2026-01-10', '2026-01-10', '2026-01-20')).toBe(true);
    expect(isDateInRange('2026-01-21', '2026-01-10', '2026-01-20')).toBe(false);
    expect(isDateInRange('2026-01-01')).toBe(true);
  });

  it('clamps month arithmetic to the target month length', () => {
    expect(toIsoDate(addMonths(new Date(2026, 0, 31), 1))).toBe('2026-02-28');
  });

  it('builds full weeks covering the month', () => {
    const weeks = getCalendarWeeks(new Date(2026, 1, 1), 1);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(toIsoDate(weeks[0]![0]!)).toBe('2026-01-26');
  });
});
