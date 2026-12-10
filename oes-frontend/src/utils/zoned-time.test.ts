import { describe, expect, it } from 'vitest';

import {
  isoToZonedInput,
  zonedDay,
  zonedDayBoundary,
  zonedInputToIso,
  zonedNow,
} from './zoned-time';

const KOLKATA = 'Asia/Kolkata';
const NEW_YORK = 'America/New_York';

describe('zoned time form values', () => {
  it('reads a form value in the zone and keeps that zone offset', () => {
    expect(zonedInputToIso('2027-01-15T09:00', KOLKATA)).toBe('2027-01-15T09:00:00+05:30');
    expect(zonedInputToIso('2027-01-15T09:00', 'UTC')).toBe('2027-01-15T09:00:00+00:00');
  });

  it('uses the offset in force on that date (daylight saving)', () => {
    expect(zonedInputToIso('2027-01-15T09:00', NEW_YORK)).toBe('2027-01-15T09:00:00-05:00');
    expect(zonedInputToIso('2027-07-15T09:00', NEW_YORK)).toBe('2027-07-15T09:00:00-04:00');
  });

  it('shows an instant as the wall time of the zone, whatever the browser zone is', () => {
    expect(isoToZonedInput('2027-01-15T03:30:00.000Z', KOLKATA)).toBe('2027-01-15T09:00');
    expect(isoToZonedInput('2027-01-15T09:00:00+05:30', KOLKATA)).toBe('2027-01-15T09:00');
    expect(isoToZonedInput('2027-01-15T23:30:00-05:00', KOLKATA)).toBe('2027-01-16T10:00');
  });

  it('round-trips a value', () => {
    for (const zone of [KOLKATA, NEW_YORK, 'UTC']) {
      const iso = zonedInputToIso('2027-03-04T17:45', zone);
      expect(iso).not.toBeNull();
      expect(isoToZonedInput(iso ?? '', zone)).toBe('2027-03-04T17:45');
    }
  });

  it('rejects values that are not a real date and time', () => {
    expect(zonedInputToIso('', KOLKATA)).toBeNull();
    expect(zonedInputToIso('2027-02-30T09:00', KOLKATA)).toBeNull();
    expect(zonedInputToIso('2027-13-01T09:00', KOLKATA)).toBeNull();
    expect(zonedInputToIso('2027-01-15T25:00', KOLKATA)).toBeNull();
    expect(zonedInputToIso('2027-01-15', KOLKATA)).toBeNull();
    expect(isoToZonedInput('not a date', KOLKATA)).toBe('');
  });

  it('finds the first and last minute of a calendar day and the day of an instant', () => {
    expect(zonedDayBoundary('2027-01-15', 'start', KOLKATA)).toBe('2027-01-15T00:00:00+05:30');
    expect(zonedDayBoundary('2027-01-15', 'end', KOLKATA)).toBe('2027-01-15T23:59:00+05:30');
    expect(zonedDay('2027-01-15T20:00:00.000Z', KOLKATA)).toBe('2027-01-16');
    expect(zonedNow(KOLKATA, new Date('2027-01-15T03:30:00Z'))).toBe('2027-01-15T09:00');
  });
});
