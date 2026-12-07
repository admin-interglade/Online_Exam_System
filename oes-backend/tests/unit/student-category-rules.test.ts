import { describe, expect, it } from 'vitest';

import {
  createExamBodySchema,
  updateExamBodySchema,
} from '../../src/modules/exams/admin-exams.schemas.js';
import {
  createCategoryBodySchema,
  updateCategoryBodySchema,
} from '../../src/modules/student-categories/student-category-management.schemas.js';
import {
  categoriesOverlap,
  codeFromName,
  expandGrades,
  gradesToRange,
  isCalendarDate,
} from '../../src/modules/student-categories/student-category-rules.js';

const junior = { minAge: 9, maxAge: 12, minGrade: 4, maxGrade: 6 };

describe('category rules', () => {
  it('turns consecutive grades into a range, in any order', () => {
    expect(gradesToRange([6, 4, 5])).toEqual({ ok: true, minGrade: 4, maxGrade: 6 });
    expect(gradesToRange([7])).toEqual({ ok: true, minGrade: 7, maxGrade: 7 });
  });

  it('rejects empty, duplicate and non-consecutive grades', () => {
    expect(gradesToRange([]).ok).toBe(false);
    expect(gradesToRange([4, 4, 5]).ok).toBe(false);
    expect(gradesToRange([4, 6])).toMatchObject({ ok: false });
  });

  it('expands a grade range for display', () => {
    expect(expandGrades(4, 6)).toEqual([4, 5, 6]);
  });

  it('overlaps only when both age and grade ranges intersect (inclusive)', () => {
    expect(categoriesOverlap(junior, { ...junior, minAge: 12, maxAge: 15 })).toBe(true);
    expect(categoriesOverlap(junior, { ...junior, minAge: 13, maxAge: 15 })).toBe(false);
    expect(categoriesOverlap(junior, { ...junior, minGrade: 6, maxGrade: 8 })).toBe(true);
    // Same ages, different grades: a different audience, so no overlap.
    expect(categoriesOverlap(junior, { ...junior, minGrade: 7, maxGrade: 9 })).toBe(false);
  });

  it('builds a code from a name', () => {
    expect(codeFromName('Junior (Grades 5-7)')).toBe('JUNIOR-GRADES-5-7');
    expect(codeFromName('Écolier')).toBe('ECOLIER');
    expect(codeFromName('!!!')).toBe('CATEGORY');
  });

  it('accepts only real calendar dates', () => {
    expect(isCalendarDate('2026-02-28')).toBe(true);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('26-02-01')).toBe(false);
  });
});

describe('category request schemas', () => {
  const valid = { name: ' Junior ', minAge: 9, maxAge: 12, grades: [4, 5, 6] };

  it('applies defaults and trims', () => {
    const parsed = createCategoryBodySchema.parse(valid);
    expect(parsed).toMatchObject({ name: 'Junior', active: true, priority: 100 });
  });

  it('rejects a minimum age above the maximum, on the minAge field', () => {
    const result = createCategoryBodySchema.safeParse({ ...valid, minAge: 13 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['minAge']);
  });

  it('rejects negative ages, unknown grades, bad dates and unknown fields', () => {
    expect(createCategoryBodySchema.safeParse({ ...valid, minAge: -1 }).success).toBe(false);
    expect(createCategoryBodySchema.safeParse({ ...valid, grades: [13] }).success).toBe(false);
    expect(
      createCategoryBodySchema.safeParse({ ...valid, ageCutoffDate: '2026-02-30' }).success,
    ).toBe(false);
    expect(createCategoryBodySchema.safeParse({ ...valid, organizationId: 'x' }).success).toBe(
      false,
    );
    expect(
      createCategoryBodySchema.safeParse({ ...valid, ageCutoffDate: '2026-11-01' }).success,
    ).toBe(true);
  });

  it('needs at least one changed field to update', () => {
    expect(updateCategoryBodySchema.safeParse({}).success).toBe(false);
    expect(
      updateCategoryBodySchema.safeParse({ expectedUpdatedAt: '2026-12-07T10:00:00Z' }).success,
    ).toBe(false);
    expect(updateCategoryBodySchema.safeParse({ maxAge: 14 }).success).toBe(true);
  });

  it('does not let an update change the active status or code', () => {
    expect(updateCategoryBodySchema.safeParse({ active: false }).success).toBe(false);
    expect(updateCategoryBodySchema.safeParse({ code: 'X' }).success).toBe(false);
  });
});

describe('exam configuration schemas', () => {
  const id = '3f2b8f0e-6f5e-4c53-9a3c-0f6a6a1d2b11';
  const valid = {
    code: 'math-1',
    title: 'Maths Olympiad',
    categoryId: id,
    examLevelId: id,
    durationMinutes: 60,
    totalMarks: 100,
  };

  it('creates with optional ages, upper-casing the code', () => {
    expect(createExamBodySchema.parse(valid).code).toBe('MATH-1');
    expect(createExamBodySchema.safeParse({ ...valid, minAge: 9, maxAge: 12 }).success).toBe(true);
  });

  it('needs both ages or neither, in order', () => {
    expect(createExamBodySchema.safeParse({ ...valid, minAge: 9 }).success).toBe(false);
    expect(createExamBodySchema.safeParse({ ...valid, minAge: 13, maxAge: 12 }).success).toBe(
      false,
    );
    expect(updateExamBodySchema.safeParse({ minAge: 9, maxAge: 12 }).success).toBe(true);
    expect(updateExamBodySchema.safeParse({ minAge: null, maxAge: null }).success).toBe(true);
    expect(updateExamBodySchema.safeParse({ minAge: 9, maxAge: null }).success).toBe(false);
  });

  it('does not accept a publication status or unknown fields', () => {
    expect(updateExamBodySchema.safeParse({ status: 'PUBLISHED' }).success).toBe(false);
    expect(createExamBodySchema.safeParse({ ...valid, status: 'PUBLISHED' }).success).toBe(false);
  });
});
