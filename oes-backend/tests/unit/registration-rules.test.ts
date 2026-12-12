import { describe, expect, it } from 'vitest';

import {
  AGE_RANGE,
  calculateAge,
  checkDateOfBirth,
  isValidMobile,
  normalizeMobile,
  todayInTimeZone,
} from '../../src/modules/auth/registration.rules.js';

describe('registration rules', () => {
  describe('calculateAge', () => {
    it('counts whole years and turns older on the birthday itself', () => {
      expect(calculateAge('2014-06-15', '2026-06-14')).toBe(11);
      expect(calculateAge('2014-06-15', '2026-06-15')).toBe(12);
      expect(calculateAge('2014-06-15', '2026-12-31')).toBe(12);
    });

    it('treats a 29 February birthday as passed on 1 March in non-leap years', () => {
      expect(calculateAge('2016-02-29', '2027-02-28')).toBe(10);
      expect(calculateAge('2016-02-29', '2027-03-01')).toBe(11);
    });
  });

  describe('checkDateOfBirth', () => {
    const today = '2026-12-02';

    it('rejects a future date', () => {
      expect(checkDateOfBirth('2026-12-03', today)).toEqual({ ok: false, issue: 'IN_FUTURE' });
    });

    it('enforces the allowed age range', () => {
      expect(checkDateOfBirth('2023-01-01', today)).toEqual({ ok: false, issue: 'TOO_YOUNG' });
      expect(checkDateOfBirth('1990-01-01', today)).toEqual({ ok: false, issue: 'TOO_OLD' });
      expect(checkDateOfBirth('2014-01-01', today)).toEqual({ ok: true, age: 12 });
      expect(AGE_RANGE.min).toBeLessThan(AGE_RANGE.max);
    });

    it('counts the age on the cut-off date but rejects future dates against today', () => {
      // 9 today, but already 10 on a cut-off date after the birthday.
      expect(checkDateOfBirth('2017-03-15', today)).toEqual({ ok: true, age: 9 });
      expect(checkDateOfBirth('2017-03-15', today, '2027-06-01')).toEqual({ ok: true, age: 10 });
      // Born before a past cut-off date: still too young on that date.
      expect(checkDateOfBirth('2022-12-01', today, '2026-06-01')).toEqual({
        ok: false,
        issue: 'TOO_YOUNG',
      });
      expect(checkDateOfBirth('2026-12-03', today, '2027-06-01')).toEqual({
        ok: false,
        issue: 'IN_FUTURE',
      });
    });
  });

  describe('todayInTimeZone', () => {
    it('uses the calendar date in India, not UTC', () => {
      // 20:00 UTC on 1 Dec is already 01:30 on 2 Dec in India.
      expect(todayInTimeZone(new Date('2026-12-01T20:00:00Z'))).toBe('2026-12-02');
      expect(todayInTimeZone(new Date('2026-12-01T18:00:00Z'))).toBe('2026-12-01');
    });
  });

  describe('mobile numbers', () => {
    it('normalizes separators away so duplicates are detected', () => {
      expect(normalizeMobile(' +91 98765-43210 ')).toBe('+919876543210');
      expect(normalizeMobile('(987) 654.3210')).toBe('9876543210');
    });

    it('accepts 7–15 digits with an optional leading plus', () => {
      expect(isValidMobile('+91 98765 43210')).toBe(true);
      expect(isValidMobile('9876543')).toBe(true);
      expect(isValidMobile('123456')).toBe(false);
      expect(isValidMobile('+1234567890123456')).toBe(false);
      expect(isValidMobile('98765abc10')).toBe(false);
      expect(isValidMobile('98+765')).toBe(false);
    });
  });
});
