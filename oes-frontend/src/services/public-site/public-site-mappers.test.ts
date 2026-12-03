import { describe, expect, it } from 'vitest';

import {
  parseEligibilityOptions,
  parseEligibilityResult,
  parseExamSchedules,
} from './public-exam-parsers';
import { mapCategories, mapRegistrationFee } from './public-site-service';

describe('public-site responses from the backend ({ data } envelope)', () => {
  it('reads the registration fee, and treats null or malformed as not published', () => {
    expect(mapRegistrationFee({ data: { amount: 499, currency: 'INR' } })).toEqual({
      amount: 499,
      currency: 'INR',
    });
    expect(mapRegistrationFee({ data: null })).toBeNull();
    expect(mapRegistrationFee({ data: { amount: '499', currency: 'INR' } })).toBeNull();
  });

  it('reads categories and drops malformed items', () => {
    expect(
      mapCategories({
        data: [
          { id: 'c1', name: 'Junior', appliesTo: 'Grades 1–4' },
          { id: 'c2', name: 'Broken' },
        ],
      }),
    ).toEqual([{ id: 'c1', name: 'Junior', appliesTo: 'Grades 1–4' }]);
  });

  it('reads paginated exam schedules, eligibility options and results', () => {
    const schedules = parseExamSchedules({
      data: [
        {
          id: 'e1',
          name: 'Winter Olympiad',
          published: true,
          level: { id: 'l1', name: 'Level 1' },
          categories: [],
          examStartsAt: '2026-12-15T04:30:00.000Z',
          examEndsAt: '2026-12-15T06:30:00.000Z',
          registrationOpensAt: null,
          registrationClosesAt: '2026-12-10T18:29:59.000Z',
          timeZone: 'Asia/Kolkata',
          status: 'registration-open',
          canRegister: true,
        },
      ],
      meta: { pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 } },
    });
    expect(schedules.map((schedule) => schedule.name)).toEqual(['Winter Olympiad']);

    expect(
      parseEligibilityOptions({
        data: { grades: [{ id: '6', name: 'Grade 6' }], examSpecific: false, exams: [] },
      }).grades,
    ).toEqual([{ id: '6', name: 'Grade 6' }]);

    expect(
      parseEligibilityResult({
        data: {
          outcome: 'no-category',
          category: null,
          explanation: 'No category applies yet.',
          nextSteps: [],
          canRegister: false,
        },
      }).outcome,
    ).toBe('no-category');
  });
});
