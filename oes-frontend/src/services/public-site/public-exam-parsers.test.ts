import { describe, expect, it } from 'vitest';

import {
  parseEligibilityOptions,
  parseEligibilityResult,
  parseExamSchedules,
} from './public-exam-parsers';

const VALID = {
  id: 'e1',
  name: 'Level 1 Qualifier',
  published: true,
  level: { id: 'l1', name: 'Level 1' },
  categories: [{ id: 'c1', name: 'Category A' }],
  examStartsAt: '2027-01-10T10:00:00+05:30',
  examEndsAt: '2027-01-11T17:00:00+05:30',
  registrationOpensAt: null,
  registrationClosesAt: '2026-12-20T23:59:00+05:30',
  timeZone: 'Asia/Kolkata',
  status: 'registration-open',
  canRegister: true,
};

describe('parseExamSchedules', () => {
  it('keeps published schedules and copies only public fields', () => {
    const [schedule] = parseExamSchedules({ items: [{ ...VALID, internalNotes: 'secret' }] });
    expect(schedule).toEqual({
      id: 'e1',
      name: 'Level 1 Qualifier',
      level: { id: 'l1', name: 'Level 1' },
      categories: [{ id: 'c1', name: 'Category A' }],
      examStartsAt: VALID.examStartsAt,
      examEndsAt: VALID.examEndsAt,
      registrationOpensAt: null,
      registrationClosesAt: VALID.registrationClosesAt,
      timeZone: 'Asia/Kolkata',
      status: 'registration-open',
      canRegister: true,
    });
    expect(schedule).not.toHaveProperty('internalNotes');
  });

  it('drops drafts, unknown statuses, bad dates and invalid time zones', () => {
    const result = parseExamSchedules([
      { ...VALID, id: 'draft', published: false },
      { ...VALID, id: 'no-flag', published: undefined },
      { ...VALID, id: 'status', status: 'draft' },
      { ...VALID, id: 'date', examStartsAt: 'soon' },
      { ...VALID, id: 'zone', timeZone: 'Mars/Olympus' },
      { ...VALID, id: 'ok' },
    ]);
    expect(result.map((schedule) => schedule.id)).toEqual(['ok']);
  });

  it('never offers registration unless the exam is open and the backend allows it', () => {
    const [closed, notAllowed] = parseExamSchedules([
      { ...VALID, id: 'a', status: 'registration-closed', canRegister: true },
      { ...VALID, id: 'b', canRegister: 'yes' },
    ]);
    expect(closed?.canRegister).toBe(false);
    expect(notAllowed?.canRegister).toBe(false);
  });

  it('rejects a payload that is not a list', () => {
    expect(() => parseExamSchedules({ data: 'nope' })).toThrow();
  });
});

describe('parseEligibilityOptions', () => {
  it('reads grades, exams and whether rules are exam-specific', () => {
    expect(
      parseEligibilityOptions({
        grades: [{ id: 'g3', name: 'Grade 3' }, { id: 'broken' }],
        examSpecific: true,
        exams: [{ id: 'e1', name: 'Exam' }],
      }),
    ).toEqual({
      grades: [{ id: 'g3', name: 'Grade 3' }],
      examSpecific: true,
      exams: [{ id: 'e1', name: 'Exam' }],
    });
  });
});

describe('parseEligibilityResult', () => {
  it('returns the backend decision as-is', () => {
    expect(
      parseEligibilityResult({
        outcome: 'eligible',
        category: { id: 'c1', name: 'Category A', description: 'Juniors' },
        explanation: 'You are in Category A.',
        nextSteps: ['Register', 42],
        canRegister: true,
      }),
    ).toEqual({
      outcome: 'eligible',
      category: { id: 'c1', name: 'Category A', description: 'Juniors' },
      explanation: 'You are in Category A.',
      nextSteps: ['Register'],
      canRegister: true,
    });
  });

  it('never invents a category when none matched', () => {
    const result = parseEligibilityResult({
      outcome: 'no-category',
      category: { id: 'c9', name: 'Should be ignored' },
      explanation: 'No category is configured for Grade 1.',
      canRegister: true,
    });
    expect(result.category).toBeNull();
    expect(result.canRegister).toBe(false);
  });

  it('treats an "eligible" answer without a category as a broken response', () => {
    expect(() =>
      parseEligibilityResult({ outcome: 'eligible', category: null, explanation: 'Yes' }),
    ).toThrow();
  });
});
