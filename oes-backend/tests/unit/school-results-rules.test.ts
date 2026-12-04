import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/common/errors/app-error.js';
import type { Principal } from '../../src/common/security/principal.js';
import {
  compare,
  effectiveExportStatus,
  exportFileName,
  MIN_COMPARISON_OTHERS,
  nextEligibleLevel,
  qualificationStatus,
  requireSchoolScope,
  resultStatus,
  round1,
} from '../../src/modules/school-results/school-results.rules.js';
import {
  createExportBodySchema,
  resultsQuerySchema,
} from '../../src/modules/school-results/school-results.schemas.js';

const principal = (schoolId: string | null): Principal => ({
  userId: 'u',
  sessionId: 's',
  roles: ['SCHOOL_ADMIN'],
  permissions: [],
  tenant: { organizationId: 'org', schoolId },
  expiresAt: new Date(),
});

const levels = [
  { id: 'l1', code: 'L1', name: 'Level 1', sequence: 1, isActive: true },
  { id: 'l3', code: 'L3', name: 'Level 3', sequence: 3, isActive: true },
  { id: 'l2', code: 'L2', name: 'Level 2', sequence: 2, isActive: false },
];

describe('school results rules', () => {
  it('takes the school from the session only', () => {
    expect(requireSchoolScope(principal('school'))).toEqual({
      organizationId: 'org',
      schoolId: 'school',
    });
    expect(() => requireSchoolScope(principal(null))).toThrow(AppError);
  });

  it('counts only published results', () => {
    expect(resultStatus('PUBLISHED', 'PASS')).toBe('PASS');
    expect(resultStatus('PUBLISHED', 'DISQUALIFIED')).toBe('DISQUALIFIED');
    expect(resultStatus('PROVISIONAL', 'PASS')).toBe('PENDING');
    expect(resultStatus('WITHHELD', 'FAIL')).toBe('PENDING');
    expect(qualificationStatus('PUBLISHED', 'PASS')).toBe('QUALIFIED');
    expect(qualificationStatus('PUBLISHED', 'FAIL')).toBe('NOT_QUALIFIED');
    expect(qualificationStatus('PUBLISHED', 'DISQUALIFIED')).toBe('NOT_QUALIFIED');
    expect(qualificationStatus('PROVISIONAL', 'PASS')).toBe('PENDING');
  });

  it('offers the next active level to qualified students only', () => {
    // Level 2 is inactive, so Level 1 qualifiers move to Level 3.
    expect(nextEligibleLevel('QUALIFIED', 1, levels)?.id).toBe('l3');
    expect(nextEligibleLevel('QUALIFIED', 3, levels)).toBeNull();
    expect(nextEligibleLevel('NOT_QUALIFIED', 1, levels)).toBeNull();
    expect(nextEligibleLevel('PENDING', 1, levels)).toBeNull();
  });

  it('rounds to one decimal and keeps null', () => {
    expect(round1(71.428_57)).toBe(71.4);
    expect(round1(72.85)).toBe(72.9);
    expect(round1(null)).toBeNull();
    expect(round1(Number.NaN)).toBeNull();
  });

  it('compares from rounded averages and hides small comparison populations', () => {
    expect(
      compare({
        schoolAverage: 78.46,
        overallAverage: 72.44,
        schoolStudents: 3,
        overallStudents: 9,
      }),
    ).toEqual({
      schoolAverage: 78.5,
      overallAverage: 72.4,
      difference: 6.1,
      schoolStudents: 3,
      overallStudents: 9,
      comparison: 'AVAILABLE',
    });
    const few = compare({
      schoolAverage: 80,
      overallAverage: 75,
      schoolStudents: 3,
      overallStudents: 3 + MIN_COMPARISON_OTHERS - 1,
    });
    expect(few).toMatchObject({
      schoolAverage: 80,
      overallAverage: null,
      difference: null,
      overallStudents: 0,
      comparison: 'TOO_FEW_RESULTS',
    });
    expect(
      compare({ schoolAverage: null, overallAverage: 70, schoolStudents: 0, overallStudents: 9 }),
    ).toMatchObject({ schoolAverage: null, overallAverage: 70, difference: null });
  });

  it('names export files without user text and expires completed exports', () => {
    expect(exportFileName('QUALIFIED_STUDENTS', 'PDF', '2026-12-04')).toBe(
      'qualified-students-2026-12-04.pdf',
    );
    const now = new Date('2026-12-04T10:00:00Z');
    expect(effectiveExportStatus('COMPLETED', new Date('2026-12-04T09:59:59Z'), now)).toBe(
      'EXPIRED',
    );
    expect(effectiveExportStatus('COMPLETED', new Date('2026-12-05T00:00:00Z'), now)).toBe(
      'COMPLETED',
    );
    expect(effectiveExportStatus('FAILED', null, now)).toBe('FAILED');
  });
});

describe('school results schemas', () => {
  it('parses sorting and rejects unknown fields or half ranges', () => {
    const parsed = resultsQuerySchema.parse({ sort: '-score,studentName', grade: '9' });
    expect(parsed.sort).toEqual([
      { field: 'score', direction: 'desc' },
      { field: 'studentName', direction: 'asc' },
    ]);
    expect(parsed.grade).toBe(9);
    expect(resultsQuerySchema.parse({}).sort[0]).toEqual({ field: 'examDate', direction: 'desc' });
    expect(resultsQuerySchema.safeParse({ schoolId: 'x' }).success).toBe(false);
    expect(resultsQuerySchema.safeParse({ from: '2026-01-01' }).success).toBe(false);
    expect(resultsQuerySchema.safeParse({ sort: 'email' }).success).toBe(false);
  });

  it('validates export requests per report type', () => {
    expect(
      createExportBodySchema.parse({ reportType: 'QUALIFIED_STUDENTS', format: 'PDF' }).filters,
    ).toEqual({ qualificationStatus: 'QUALIFIED' });
    expect(
      createExportBodySchema.safeParse({ reportType: 'SECTION_PERFORMANCE', format: 'XLSX' })
        .success,
    ).toBe(false);
    expect(
      createExportBodySchema.safeParse({
        reportType: 'RESULTS',
        format: 'XLSX',
        filters: { schoolId: 'x' },
      }).success,
    ).toBe(false);
  });
});
