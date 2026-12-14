import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseAttemptReview,
  parsePublication,
  parseReadiness,
  parseReviewList,
  parseReviewSummary,
} from './result-review-parsers';

const EXAM = '6f1c2d3e-0000-4000-8000-000000000001';
const ATTEMPT = '6f1c2d3e-0000-4000-8000-000000000002';

const wrap = (data: unknown) => ({ data });

const SUMMARY = {
  examId: EXAM,
  examTitle: 'Olympiad Level 1',
  examLevel: 'LEVEL_1',
  levelName: 'Level 1',
  examCycle: '2026-27',
  totalAttempts: 5,
  evaluatedAttempts: 4,
  pendingEvaluation: 1,
  eligibleResults: 3,
  publishedResults: 0,
  flaggedAttempts: 2,
  pendingReview: 1,
  withheldAttempts: 0,
  disqualifiedAttempts: 0,
  statistics: {
    passCount: 2,
    failCount: 1,
    passPercentage: 66.67,
    averageScore: 61.5,
    highestScore: 88,
    lowestScore: -2,
  },
  scoreDistribution: [{ range: '0-20%', count: 1 }],
  stage: 'IN_REVIEW',
  latestPublication: null,
};

const ITEM = {
  attemptId: ATTEMPT,
  resultId: null,
  studentId: 'student-1',
  studentName: 'Asha Rao',
  schoolId: null,
  schoolName: null,
  categoryId: null,
  category: null,
  score: null,
  maximumMarks: null,
  percentage: null,
  result: null,
  qualificationStatus: null,
  reviewStatus: 'PENDING_EVALUATION',
  proctoringFlags: 0,
  highestSeverity: null,
  needsReview: false,
  submittedAt: '2026-12-01T10:00:00Z',
};

const PUBLICATION = {
  publicationId: null,
  examId: EXAM,
  status: 'NOT_PUBLISHED',
  scope: null,
  categoryIds: [],
  scheduledAt: null,
  publishedAt: null,
  publicationVersion: null,
  eligibleCount: 0,
  publishedCount: 0,
  withheldCount: 0,
  disqualifiedCount: 0,
  failure: null,
  leaderboard: { status: 'PENDING', rankingVersion: null, message: null },
  notifications: { sent: 0, pending: 0 },
  alreadyPublished: false,
  published: 0,
};

describe('result review parsers', () => {
  it('reads a summary, keeping decimals and a negative lowest score', () => {
    const summary = parseReviewSummary(wrap(SUMMARY));
    expect(summary.statistics.passPercentage).toBe(66.67);
    expect(summary.statistics.lowestScore).toBe(-2);
    expect(summary.stage).toBe('IN_REVIEW');
  });

  it('rejects an unknown stage or a missing count instead of guessing', () => {
    expect(() => parseReviewSummary(wrap({ ...SUMMARY, stage: 'DONE' }))).toThrow(ApiError);
    expect(() => parseReviewSummary(wrap({ ...SUMMARY, pendingReview: undefined }))).toThrow(
      ApiError,
    );
  });

  it('reads a list item that is not evaluated yet', () => {
    const list = parseReviewList(
      wrap({ items: [ITEM], pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 } }),
    );
    expect(list.items[0]?.score).toBeNull();
    expect(list.items[0]?.reviewStatus).toBe('PENDING_EVALUATION');
  });

  it('rejects an unknown review status or decision', () => {
    expect(() =>
      parseReviewList(
        wrap({
          items: [{ ...ITEM, reviewStatus: 'MAYBE' }],
          pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
        }),
      ),
    ).toThrow(ApiError);
    expect(() =>
      parseAttemptReview(
        wrap({
          attemptId: ATTEMPT,
          allowedDecisions: ['PARDON'],
        }),
      ),
    ).toThrow(ApiError);
  });

  it('reads readiness with its blockers', () => {
    const readiness = parseReadiness(
      wrap({
        examId: EXAM,
        scope: 'ALL',
        categoryIds: [],
        ready: false,
        blockers: ['Results cannot be published because 1 attempt is still pending review.'],
        counts: {
          total: 5,
          pendingEvaluation: 0,
          pendingReview: 1,
          toPublish: 4,
          alreadyPublished: 0,
          withheld: 0,
          disqualified: 0,
        },
        scheduled: null,
      }),
    );
    expect(readiness.ready).toBe(false);
    expect(readiness.blockers).toHaveLength(1);
  });

  it('reads a publication that has not happened', () => {
    const publication = parsePublication(wrap(PUBLICATION));
    expect(publication.status).toBe('NOT_PUBLISHED');
    expect(publication.publicationId).toBeNull();
    expect(() => parsePublication(wrap({ ...PUBLICATION, status: 'LIVE' }))).toThrow(ApiError);
  });
});
