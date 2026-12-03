import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { canSignIn } from '../../src/modules/auth/access.js';
import {
  escapeLikePattern,
  generateSchoolCode,
  isValidSchoolPhone,
  normalizeGrades,
  normalizeSchoolCode,
  normalizeSchoolPhone,
  SCHOOL_CODE_PATTERN,
} from '../../src/modules/schools/school-rules.js';

describe('school rules (ADR 0008)', () => {
  it('generates readable codes that pass the code pattern', () => {
    const codes = new Set(Array.from({ length: 200 }, generateSchoolCode));
    for (const code of codes) {
      expect(code).toMatch(/^SCH-[A-HJ-NP-Z2-9]{6}$/);
      expect(SCHOOL_CODE_PATTERN.test(code)).toBe(true);
    }
    expect(codes.size).toBeGreaterThan(195);
  });

  it('normalizes codes to upper case and rejects bad shapes', () => {
    expect(normalizeSchoolCode('  sch-12 ')).toBe('SCH-12');
    for (const bad of ['AB', '-ABC', 'AB C', 'ABC_1', 'A'.repeat(21)]) {
      expect(SCHOOL_CODE_PATTERN.test(normalizeSchoolCode(bad))).toBe(false);
    }
  });

  it('validates and normalizes phone numbers', () => {
    expect(isValidSchoolPhone('+91 80 2345-6789')).toBe(true);
    expect(normalizeSchoolPhone('+91 (80) 2345-6789')).toBe('+918023456789');
    for (const bad of ['123456', '12345678901234567', 'call me', '91-80-abc']) {
      expect(isValidSchoolPhone(bad)).toBe(false);
    }
  });

  it('sorts and de-duplicates grades, and escapes LIKE wildcards', () => {
    expect(normalizeGrades([10, 2, 10, 1])).toEqual([1, 2, 10]);
    expect(escapeLikePattern('50%_a\\b')).toBe('50\\%\\_a\\\\b');
  });

  it('refuses School Admins of a deactivated school but not other roles', () => {
    expect(canSignIn([ROLES.SCHOOL_ADMIN], 'ACTIVE', true)).toBe(true);
    expect(canSignIn([ROLES.SCHOOL_ADMIN], 'ACTIVE', false)).toBe(false);
    expect(canSignIn([ROLES.STUDENT], 'ACTIVE', false)).toBe(true);
    expect(canSignIn([ROLES.PORTAL_ADMIN], 'ACTIVE', false)).toBe(true);
  });
});
