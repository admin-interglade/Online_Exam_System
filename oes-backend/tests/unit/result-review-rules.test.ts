import { describe, expect, it } from 'vitest';

import {
  allowedDecisions,
  bandOf,
  DECISION_RESULT,
  excludedFromPopulation,
  needsReview,
  publicationMessage,
  REVIEW_STATUSES,
  reviewStatusOf,
  scheduleProblem,
  scopeBlockers,
} from '../../src/modules/result-review/result-review.rules.js';
import {
  publishBodySchema,
  reviewDecisionBodySchema,
  reviewListQuerySchema,
  scheduleBodySchema,
} from '../../src/modules/result-review/result-review.schemas.js';

const facts = (overrides: Partial<Parameters<typeof reviewStatusOf>[0]> = {}) => ({
  attemptDisqualified: false,
  evaluated: true,
  resultStatus: 'PROVISIONAL' as const,
  reviewStatus: null,
  needsReview: false,
  ...overrides,
});

describe('reviewStatusOf', () => {
  it('derives each status from the attempt, result, decision and flags', () => {
    expect(reviewStatusOf(facts())).toBe('READY_TO_PUBLISH');
    expect(reviewStatusOf(facts({ needsReview: true }))).toBe('PENDING_REVIEW');
    expect(reviewStatusOf(facts({ evaluated: false }))).toBe('PENDING_EVALUATION');
    expect(reviewStatusOf(facts({ resultStatus: null }))).toBe('PENDING_EVALUATION');
    expect(reviewStatusOf(facts({ resultStatus: 'PUBLISHED', needsReview: true }))).toBe(
      'PUBLISHED',
    );
    expect(reviewStatusOf(facts({ reviewStatus: 'APPROVED', needsReview: true }))).toBe('APPROVED');
    expect(reviewStatusOf(facts({ reviewStatus: 'WITHHELD', resultStatus: 'WITHHELD' }))).toBe(
      'WITHHELD',
    );
    // Withheld by an older flow, without a decision row.
    expect(reviewStatusOf(facts({ resultStatus: 'WITHHELD' }))).toBe('WITHHELD');
  });

  it('treats an attempt disqualified during the exam as DISQUALIFIED, whatever else', () => {
    expect(reviewStatusOf(facts({ attemptDisqualified: true, evaluated: false }))).toBe(
      'DISQUALIFIED',
    );
  });
});

describe('needsReview', () => {
  it('needs a rule flag or a CRITICAL event; WARNING events alone do not block', () => {
    expect(needsReview({ flaggedByRules: false, criticalFlags: 0 })).toBe(false);
    expect(needsReview({ flaggedByRules: true, criticalFlags: 0 })).toBe(true);
    expect(needsReview({ flaggedByRules: false, criticalFlags: 1 })).toBe(true);
  });
});

describe('transitions', () => {
  it('allows the documented decisions only', () => {
    expect(allowedDecisions('PENDING_REVIEW')).toEqual(['APPROVE', 'WITHHOLD', 'DISQUALIFY']);
    expect(allowedDecisions('APPROVED')).toEqual(['WITHHOLD', 'DISQUALIFY']);
    expect(allowedDecisions('WITHHELD')).toEqual(['APPROVE', 'DISQUALIFY']);
    for (const closed of ['PENDING_EVALUATION', 'DISQUALIFIED', 'PUBLISHED'] as const) {
      expect(allowedDecisions(closed)).toEqual([]);
    }
    // Every status has an entry.
    for (const status of REVIEW_STATUSES)
      expect(Array.isArray(allowedDecisions(status))).toBe(true);
  });

  it('knows which decisions change the ranking population', () => {
    expect(excludedFromPopulation(DECISION_RESULT.WITHHOLD)).toBe(true);
    expect(excludedFromPopulation(DECISION_RESULT.DISQUALIFY)).toBe(true);
    expect(excludedFromPopulation(DECISION_RESULT.APPROVE)).toBe(false);
    expect(excludedFromPopulation('PENDING_REVIEW')).toBe(false);
  });
});

describe('scopeBlockers', () => {
  const counts = {
    total: 10,
    pendingEvaluation: 0,
    pendingReview: 0,
    toPublish: 8,
    alreadyPublished: 0,
    withheld: 1,
    disqualified: 1,
  };

  it('is empty when the scope and the exam are ready', () => {
    expect(scopeBlockers(counts, [])).toEqual([]);
  });

  it('names the pending review count first, then evaluation, then exam-wide reasons', () => {
    const blockers = scopeBlockers({ ...counts, pendingReview: 12, pendingEvaluation: 1 }, [
      'The rankings must be calculated again before publishing.',
    ]);
    expect(blockers).toEqual([
      'Results cannot be published because 12 attempts are still pending review.',
      '1 attempt has not finished evaluation.',
      'The rankings must be calculated again before publishing.',
    ]);
    expect(scopeBlockers({ ...counts, pendingReview: 1 }, [])[0]).toContain('1 attempt is still');
  });
});

describe('scheduleProblem', () => {
  const now = new Date('2026-11-14T10:00:00Z');
  it('accepts a time between one minute and 90 days ahead', () => {
    expect(scheduleProblem(new Date('2026-11-15T10:00:00Z'), now)).toBeNull();
    expect(scheduleProblem(new Date('2026-11-14T10:00:30Z'), now)).toMatch(/future/);
    expect(scheduleProblem(new Date('2026-11-13T10:00:00Z'), now)).toMatch(/future/);
    expect(scheduleProblem(new Date('2027-03-01T10:00:00Z'), now)).toMatch(/90 days/);
  });
});

describe('bandOf and the notification text', () => {
  it('puts percentages in the five dashboard bands', () => {
    expect([0, 20, 20.01, 40, 60, 80, 80.5, 100].map(bandOf)).toEqual([0, 0, 1, 1, 2, 3, 4, 4]);
  });

  it('names the level from the exam', () => {
    expect(publicationMessage('Level 1').message).toBe(
      'Your Level 1 examination result has been published. View your result to see your score, ranking and qualification status.',
    );
    expect(publicationMessage(null).message).toContain('Your examination result');
  });
});

describe('request schemas', () => {
  it('requires a reason of 5+ characters to withhold or disqualify, not to approve', () => {
    expect(reviewDecisionBodySchema.safeParse({ decision: 'APPROVE' }).success).toBe(true);
    expect(reviewDecisionBodySchema.safeParse({ decision: 'WITHHOLD' }).success).toBe(false);
    expect(
      reviewDecisionBodySchema.safeParse({ decision: 'DISQUALIFY', reason: '  ok  ' }).success,
    ).toBe(false);
    expect(
      reviewDecisionBodySchema.safeParse({
        decision: 'DISQUALIFY',
        reason: 'Confirmed unauthorized assistance during examination.',
      }).success,
    ).toBe(true);
    expect(
      reviewDecisionBodySchema.safeParse({ decision: 'APPROVE', reason: 'x', extra: 1 }).success,
    ).toBe(false);
  });

  it('accepts the documented publish bodies and the earlier { confirm: true }', () => {
    const ok = (body: unknown) => publishBodySchema.safeParse(body).success;
    expect(ok({ scope: 'ALL', publishAt: null })).toBe(true);
    expect(ok({ scope: 'ALL', publishAt: '2026-11-15T10:00:00Z' })).toBe(true);
    expect(
      ok({
        scope: 'CATEGORY',
        categoryIds: ['7b0f6a0e-9a52-4d38-8e0b-3a3d4f1f0c11'],
        publishAt: null,
      }),
    ).toBe(true);
    expect(ok({ confirm: true })).toBe(true);
    expect(ok({})).toBe(false);
    expect(ok({ scope: 'CATEGORY', publishAt: null })).toBe(false);
    expect(ok({ scope: 'ALL', categoryIds: ['7b0f6a0e-9a52-4d38-8e0b-3a3d4f1f0c11'] })).toBe(false);
    expect(scheduleBodySchema.safeParse({ scope: 'ALL' }).success).toBe(false);
  });

  it('reads list filters from the query string', () => {
    const parsed = reviewListQuerySchema.parse({
      flagged: 'true',
      minPercentage: '40',
      maxPercentage: '90',
      page: '2',
      pageSize: '25',
    });
    expect(parsed).toMatchObject({ flagged: 'true', minPercentage: 40, page: 2, pageSize: 25 });
    expect(
      reviewListQuerySchema.safeParse({ minPercentage: '80', maxPercentage: '20' }).success,
    ).toBe(false);
    expect(reviewListQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false);
  });
});
