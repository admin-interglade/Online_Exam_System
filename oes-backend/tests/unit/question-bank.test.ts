import { describe, expect, it } from 'vitest';

import {
  escapeLike,
  lockedFields,
  parseTopicFilter,
  REVIEW_STATUSES,
  reviewTransition,
} from '../../src/modules/question-bank/question-bank.rules.js';
import {
  reviewQuestionsBodySchema,
  updateQuestionBodySchema,
} from '../../src/modules/question-bank/question-bank.schemas.js';

const ID = '3f2b8f0e-6f5e-4c53-9a3c-0f6a6a1d2b11';

describe('review transitions', () => {
  it('approves anything not yet approved', () => {
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED'] as const) {
      expect(reviewTransition(status, 'APPROVE')).toEqual({ ok: true, next: 'APPROVED' });
    }
    expect(reviewTransition('APPROVED', 'APPROVE')).toEqual({
      ok: false,
      reason: 'ALREADY_APPROVED',
    });
  });

  it('rejects only questions still waiting, never approved ones', () => {
    expect(reviewTransition('PENDING_REVIEW', 'REJECT')).toEqual({ ok: true, next: 'REJECTED' });
    expect(reviewTransition('DRAFT', 'REJECT')).toEqual({ ok: true, next: 'REJECTED' });
    expect(reviewTransition('REJECTED', 'REJECT')).toEqual({
      ok: false,
      reason: 'ALREADY_REJECTED',
    });
    expect(reviewTransition('APPROVED', 'REJECT')).toEqual({
      ok: false,
      reason: 'APPROVED_LOCKED',
    });
  });

  it('covers every status', () => {
    expect(REVIEW_STATUSES).toEqual(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED']);
  });
});

describe('edit locks', () => {
  it('allows everything before approval', () => {
    expect(lockedFields('PENDING_REVIEW', ['stem', 'marks', 'isActive'])).toEqual([]);
    expect(lockedFields('REJECTED', ['topic'])).toEqual([]);
  });

  it('allows only isActive on an approved question', () => {
    expect(lockedFields('APPROVED', ['isActive'])).toEqual([]);
    expect(lockedFields('APPROVED', ['stem', 'isActive', 'marks'])).toEqual(['stem', 'marks']);
  });
});

describe('filters', () => {
  it('splits, trims, lower-cases and de-duplicates topics', () => {
    expect(parseTopicFilter(' Algebra , algebra,Geometry,, ')).toEqual(['algebra', 'geometry']);
    expect(parseTopicFilter(undefined)).toEqual([]);
  });

  it('escapes like wildcards', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});

describe('request schemas', () => {
  it('requires a reason to reject, not to approve', () => {
    expect(
      reviewQuestionsBodySchema.safeParse({ questionIds: [ID], decision: 'REJECT' }).success,
    ).toBe(false);
    expect(
      reviewQuestionsBodySchema.safeParse({
        questionIds: [ID],
        decision: 'REJECT',
        reason: 'Wrong',
      }).success,
    ).toBe(true);
    expect(
      reviewQuestionsBodySchema.safeParse({ questionIds: [ID], decision: 'APPROVE' }).success,
    ).toBe(true);
  });

  it('limits and de-duplicates the batch', () => {
    expect(
      reviewQuestionsBodySchema.safeParse({ questionIds: [], decision: 'APPROVE' }).success,
    ).toBe(false);
    expect(
      reviewQuestionsBodySchema.safeParse({
        questionIds: [ID, ID.toUpperCase()],
        decision: 'APPROVE',
      }).success,
    ).toBe(false);
    const many = Array.from(
      { length: 501 },
      (_, i) => `3f2b8f0e-6f5e-4c53-9a3c-${String(i).padStart(12, '0')}`,
    );
    expect(
      reviewQuestionsBodySchema.safeParse({ questionIds: many, decision: 'APPROVE' }).success,
    ).toBe(false);
  });

  it('needs expectedUpdatedAt and at least one change', () => {
    const at = '2026-12-15T10:00:00.000Z';
    expect(updateQuestionBodySchema.safeParse({ expectedUpdatedAt: at }).success).toBe(false);
    expect(updateQuestionBodySchema.safeParse({ isActive: false }).success).toBe(false);
    expect(
      updateQuestionBodySchema.safeParse({ isActive: false, expectedUpdatedAt: at }).success,
    ).toBe(true);
    expect(updateQuestionBodySchema.safeParse({ marks: 0, expectedUpdatedAt: at }).success).toBe(
      false,
    );
    expect(updateQuestionBodySchema.safeParse({ owner: 'x', expectedUpdatedAt: at }).success).toBe(
      false,
    );
  });
});
