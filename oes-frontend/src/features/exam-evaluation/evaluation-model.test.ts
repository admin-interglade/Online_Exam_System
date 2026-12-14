import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type EvaluationOverview } from '@/types/exam-evaluation';

import {
  canPublish,
  describeEvaluationFailure,
  formatAge,
  formatDuration,
  initialReEvaluation,
  nextKeyVersion,
  queueHealth,
  splitQuestionIds,
  toReEvaluationInput,
  validateReEvaluation,
} from './evaluation-model';

const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';

const overview = (overrides: Partial<EvaluationOverview> = {}): EvaluationOverview => ({
  examId: 'exam-1',
  answerKeyVersion: 1,
  submittedAttempts: 10,
  evaluation: { queued: 0, processing: 0, retrying: 0, failed: 0, completed: 10 },
  ranking: { status: 'COMPLETED', computedAt: '2026-12-20T09:00:00Z', population: 10 },
  published: { count: 0, publishedAt: null },
  readyToPublish: true,
  blockers: [],
  reEvaluations: [],
  failedJobs: [],
  queue: {
    queued: 0,
    processing: 0,
    retrying: 0,
    failed: 0,
    completed: 10,
    oldestQueuedAgeSeconds: null,
    avgProcessingMs: null,
  },
  ...overrides,
});

describe('re-evaluation form', () => {
  const filled = (overrides = {}) => ({
    ...initialReEvaluation(2),
    reason: 'Corrected the answer of Q-015',
    ...overrides,
  });

  it('prefills the next answer key version', () => {
    expect(nextKeyVersion(overview({ answerKeyVersion: 4 }))).toBe(5);
    expect(initialReEvaluation(5)).toMatchObject({ answerKeyVersion: '5', scope: 'ALL_ATTEMPTS' });
  });

  it('accepts a complete form for every attempt', () => {
    expect(validateReEvaluation(filled(), 2)).toEqual({});
    expect(toReEvaluationInput(filled({ reason: '  Corrected the answer of Q-015  ' }))).toEqual({
      answerKeyVersion: 2,
      reason: 'Corrected the answer of Q-015',
      scope: 'ALL_ATTEMPTS',
    });
  });

  it('only accepts the version after the current one', () => {
    expect(validateReEvaluation(filled({ answerKeyVersion: '3' }), 2).answerKeyVersion).toMatch(
      /next answer key version is 2/,
    );
    expect(validateReEvaluation(filled({ answerKeyVersion: '' }), 2).answerKeyVersion).toMatch(
      /Enter the new/,
    );
    expect(validateReEvaluation(filled({ answerKeyVersion: '2.5' }), 2).answerKeyVersion).toMatch(
      /whole number/,
    );
  });

  it('needs a reason of 5 to 500 characters', () => {
    expect(validateReEvaluation(filled({ reason: '    ' }), 2).reason).toMatch(/at least 5/);
    expect(validateReEvaluation(filled({ reason: 'abcd' }), 2).reason).toMatch(/at least 5/);
    expect(validateReEvaluation(filled({ reason: 'abcde' }), 2).reason).toBeUndefined();
    expect(validateReEvaluation(filled({ reason: 'x'.repeat(500) }), 2).reason).toBeUndefined();
    expect(validateReEvaluation(filled({ reason: 'x'.repeat(501) }), 2).reason).toMatch(/500/);
  });

  it('splits pasted question ids and drops duplicates', () => {
    expect(splitQuestionIds(`${ID_1}\n${ID_2}, ${ID_1}; `)).toEqual([ID_1, ID_2]);
    expect(splitQuestionIds('  ')).toEqual([]);
  });

  it('needs valid question ids for the affected-questions scope', () => {
    const scoped = (questionIds: string) =>
      validateReEvaluation(filled({ scope: 'AFFECTED_QUESTIONS', questionIds }), 2).questionIds;
    expect(scoped('')).toMatch(/at least one/);
    expect(scoped('not-an-id')).toMatch(/not a valid question id/);
    expect(scoped(`${ID_1} ${ID_2}`)).toBeUndefined();
    const many = Array.from(
      { length: 201 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    ).join('\n');
    expect(scoped(many)).toMatch(/at most 200/);
    // The ids are ignored (and not sent) for the all-attempts scope.
    expect(validateReEvaluation(filled({ questionIds: 'junk' }), 2)).toEqual({});
    expect(toReEvaluationInput(filled({ questionIds: 'junk' }))).not.toHaveProperty('questionIds');
    expect(
      toReEvaluationInput(filled({ scope: 'AFFECTED_QUESTIONS', questionIds: `${ID_1}\n${ID_2}` })),
    ).toMatchObject({ scope: 'AFFECTED_QUESTIONS', questionIds: [ID_1, ID_2] });
  });
});

describe('failure wording', () => {
  const failure = (code: string, kind: ConstructorParameters<typeof ApiError>[0], extra = {}) =>
    describeEvaluationFailure(new ApiError(kind, { status: 409, code, ...extra }), 'publish');

  it('explains a refused publication and lists what blocks it', () => {
    const described = failure('RESULTS_NOT_READY', 'conflict', {
      fieldErrors: [{ field: 'blockers', issue: '2 attempts are still queued' }],
    });
    expect(described.title).toMatch(/not ready to publish/);
    expect(described.message).toMatch(/Nothing was published/);
    expect(described.issues).toEqual(['2 attempts are still queued']);
    expect(described.reload).toBe(true);
  });

  it('explains a stale answer key version and asks for a reload', () => {
    const described = failure('ANSWER_KEY_VERSION_CONFLICT', 'conflict');
    expect(described.title).toMatch(/answer key version has changed/);
    expect(described.reload).toBe(true);
  });

  it('explains a re-evaluation that is already running', () => {
    const described = failure('RE_EVALUATION_IN_PROGRESS', 'conflict');
    expect(described.title).toMatch(/already running/);
    expect(described.message).toMatch(/Nothing was changed/);
  });

  it('never shows backend text for other failures', () => {
    expect(
      describeEvaluationFailure(new ApiError('forbidden', { status: 403 }), 'publish').title,
    ).toBe('Not allowed');
    expect(describeEvaluationFailure(new ApiError('notFound', { status: 404 }), 'load').title).toBe(
      'Exam not found',
    );
    expect(describeEvaluationFailure(new ApiError('network'), 'retry').title).toBe('No connection');
    const unknown = describeEvaluationFailure(new ApiError('server', { status: 500 }), 'load');
    expect(unknown.title).toMatch(/couldn't load/);
    expect(unknown.message).not.toMatch(/SELECT|stack/i);
  });
});

describe('display helpers', () => {
  it('formats how long the oldest job waited', () => {
    expect(formatAge(null)).toBe('Nothing waiting');
    expect(formatAge(45)).toBe('45 s');
    expect(formatAge(720)).toBe('12 min');
    expect(formatAge(3900)).toBe('1 h 5 min');
    expect(formatAge(7200)).toBe('2 h');
  });

  it('formats the processing time', () => {
    expect(formatDuration(null)).toBe('Not measured yet');
    expect(formatDuration(180)).toBe('180 ms');
    expect(formatDuration(2500)).toBe('2.5 s');
  });

  it('judges the queue: failed first, then workers falling behind', () => {
    expect(queueHealth(overview())).toBe('OK');
    expect(
      queueHealth(overview({ queue: { ...overview().queue, oldestQueuedAgeSeconds: 601 } })),
    ).toBe('BEHIND');
    expect(
      queueHealth(overview({ queue: { ...overview().queue, oldestQueuedAgeSeconds: 600 } })),
    ).toBe('OK');
    expect(
      queueHealth(
        overview({ queue: { ...overview().queue, failed: 1, oldestQueuedAgeSeconds: 9000 } }),
      ),
    ).toBe('FAILED');
  });

  it('offers publication only when ready and with no blocker', () => {
    expect(canPublish(overview())).toBe(true);
    expect(canPublish(overview({ readyToPublish: false }))).toBe(false);
    expect(canPublish(overview({ blockers: ['1 failed'] }))).toBe(false);
  });
});
