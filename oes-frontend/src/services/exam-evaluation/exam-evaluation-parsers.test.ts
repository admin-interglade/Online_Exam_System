import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseOverview,
  parseReEvaluationResult,
  parseStudentResult,
} from './exam-evaluation-parsers';

const PUBLISHED = {
  attemptId: 'att-1',
  evaluationStatus: 'COMPLETED',
  result: 'PASS',
  qualificationStatus: 'QUALIFIED',
  score: 52.5,
  maximumMarks: 70,
  percentage: 75,
  percentile: 91.4,
  rank: { overall: 125, category: 20, school: 4 },
  totals: { overall: 1250, category: 180, school: 35 },
  nextLevel: 'LEVEL_2',
  sections: [
    {
      sectionId: 'section-1',
      name: 'Arithmetic',
      score: 5.5,
      maximumMarks: 10,
      percentage: 55,
      correct: 3,
      incorrect: 1,
      unanswered: 1,
    },
  ],
  evaluationVersion: 2,
  publishedAt: '2026-12-20T10:00:00Z',
};

const OVERVIEW = {
  examId: 'exam-1',
  answerKeyVersion: 1,
  submittedAttempts: 1250,
  evaluation: { queued: 3, processing: 2, retrying: 1, failed: 1, completed: 1243 },
  ranking: { status: 'COMPLETED', computedAt: '2026-12-20T09:00:00Z', population: 1243 },
  published: { count: 0, publishedAt: null },
  readyToPublish: false,
  blockers: ['1 evaluation failed'],
  reEvaluations: [],
  failedJobs: [
    {
      jobId: 'job-1',
      attemptId: 'att-9',
      errorCode: 'EVALUATION_ERROR',
      errorMessage: 'Could not read the answers',
      attempts: 5,
      lastAttemptAt: '2026-12-20T09:30:00Z',
    },
  ],
  queue: {
    queued: 3,
    processing: 2,
    retrying: 1,
    failed: 1,
    completed: 1243,
    oldestQueuedAgeSeconds: 42,
    avgProcessingMs: 180,
  },
};

const wrap = (data: unknown) => ({ data });

describe('student result parser', () => {
  it('reads a published result with ranks, totals and sections', () => {
    const result = parseStudentResult(wrap(PUBLISHED));
    expect(result).toMatchObject({
      evaluationStatus: 'COMPLETED',
      result: 'PASS',
      qualificationStatus: 'QUALIFIED',
      score: 52.5,
      percentile: 91.4,
      rank: { overall: 125, category: 20, school: 4 },
      totals: { overall: 1250, category: 180, school: 35 },
      nextLevel: 'LEVEL_2',
      evaluationVersion: 2,
    });
    expect(result.evaluationStatus === 'COMPLETED' && result.sections).toHaveLength(1);
  });

  it.each(['PENDING', 'PROCESSING', 'FAILED'] as const)(
    'reads a %s status without a score',
    (status) => {
      const result = parseStudentResult(
        wrap({ attemptId: 'att-1', evaluationStatus: status, message: 'Please wait.' }),
      );
      expect(result).toEqual({
        attemptId: 'att-1',
        evaluationStatus: status,
        message: 'Please wait.',
      });
      expect('score' in result).toBe(false);
    },
  );

  it('keeps a missing rank or percentile as null instead of inventing one', () => {
    const result = parseStudentResult(
      wrap({ ...PUBLISHED, percentile: null, rank: { overall: 3 }, totals: {} }),
    );
    expect(result).toMatchObject({
      percentile: null,
      rank: { overall: 3, category: null, school: null },
      totals: { overall: null, category: null, school: null },
    });
  });

  it('refuses a broken response instead of showing a guess', () => {
    const broken = [
      { ...PUBLISHED, score: undefined },
      { ...PUBLISHED, result: 'MAYBE' },
      { ...PUBLISHED, evaluationStatus: 'DONE' },
      { ...PUBLISHED, percentage: 130 },
      { ...PUBLISHED, score: 80 },
      { ...PUBLISHED, maximumMarks: 0 },
      { ...PUBLISHED, rank: { overall: 0 } },
      { ...PUBLISHED, sections: [{ sectionId: 's' }] },
      { attemptId: 'att-1', evaluationStatus: 'PROCESSING' },
    ];
    for (const data of broken) {
      expect(() => parseStudentResult(wrap(data))).toThrow(ApiError);
    }
  });
});

describe('evaluation overview parser', () => {
  it('reads the queue, ranking, publication and failed jobs', () => {
    const overview = parseOverview(wrap(OVERVIEW));
    expect(overview.evaluation).toEqual(OVERVIEW.evaluation);
    expect(overview.ranking).toEqual({
      status: 'COMPLETED',
      computedAt: '2026-12-20T09:00:00Z',
      population: 1243,
    });
    expect(overview.queue).toMatchObject({ oldestQueuedAgeSeconds: 42, avgProcessingMs: 180 });
    expect(overview.failedJobs).toHaveLength(1);
    expect(overview.blockers).toEqual(['1 evaluation failed']);
  });

  it('never reports "ready" while the response lists a blocker', () => {
    expect(parseOverview(wrap({ ...OVERVIEW, readyToPublish: true })).readyToPublish).toBe(false);
    expect(
      parseOverview(wrap({ ...OVERVIEW, readyToPublish: true, blockers: [] })).readyToPublish,
    ).toBe(true);
  });

  it('accepts no ranking yet and an empty queue', () => {
    const overview = parseOverview(
      wrap({
        ...OVERVIEW,
        ranking: null,
        queue: { ...OVERVIEW.queue, oldestQueuedAgeSeconds: null, avgProcessingMs: null },
      }),
    );
    expect(overview.ranking).toBeNull();
    expect(overview.queue.oldestQueuedAgeSeconds).toBeNull();
  });

  it('reads the recent re-evaluations leniently (the contract gives no shape)', () => {
    const overview = parseOverview(
      wrap({
        ...OVERVIEW,
        reEvaluations: [
          {
            reEvaluationId: 're-1',
            answerKeyVersion: 2,
            status: 'COMPLETED',
            reason: 'Corrected Q-015',
            scope: 'ALL_ATTEMPTS',
            requestedAt: '2026-12-21T09:00:00Z',
            attemptsQueued: 10,
            completedCount: 10,
            failedCount: 0,
          },
          { id: 're-2', answerKeyVersion: 3, status: 'QUEUED' },
        ],
      }),
    );
    expect(overview.reEvaluations).toHaveLength(2);
    expect(overview.reEvaluations[1]).toMatchObject({
      id: 're-2',
      reason: null,
      scope: null,
      attemptsQueued: null,
    });
  });

  it('refuses missing counts or an unknown ranking status', () => {
    expect(() => parseOverview(wrap({ ...OVERVIEW, evaluation: { queued: 1 } }))).toThrow(ApiError);
    expect(() =>
      parseOverview(wrap({ ...OVERVIEW, ranking: { status: 'LATER', computedAt: null } })),
    ).toThrow(ApiError);
    expect(() => parseOverview(wrap({ ...OVERVIEW, readyToPublish: 'yes' }))).toThrow(ApiError);
  });
});

describe('re-evaluation result parser', () => {
  it('reads the 202 answer', () => {
    expect(
      parseReEvaluationResult(
        wrap({
          reEvaluationId: 're-1',
          examId: 'exam-1',
          attemptsQueued: 1250,
          answerKeyVersion: 2,
          status: 'QUEUED',
        }),
      ),
    ).toEqual({
      reEvaluationId: 're-1',
      examId: 'exam-1',
      attemptsQueued: 1250,
      answerKeyVersion: 2,
      status: 'QUEUED',
    });
  });

  it('refuses an answer without the queued count', () => {
    expect(() =>
      parseReEvaluationResult(
        wrap({ reEvaluationId: 're-1', examId: 'exam-1', answerKeyVersion: 2, status: 'QUEUED' }),
      ),
    ).toThrow(ApiError);
  });
});
