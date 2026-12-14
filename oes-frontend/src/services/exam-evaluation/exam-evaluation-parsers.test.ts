import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseOverview,
  parseReattemptEligibility,
  parseReEvaluationResult,
  parseResultSections,
  parseStudentResult,
} from './exam-evaluation-parsers';

const SECTION = {
  sectionId: 'section-1',
  name: 'Mathematical Ability',
  maxMarks: 50,
  marksObtained: 42,
  percentage: 84,
  correctCount: 21,
  incorrectCount: 2,
  unansweredCount: 2,
  averageScore: 31.5,
  topperScore: 50,
  differenceFromAverage: 10.5,
  differenceFromTopper: -8,
};

const PUBLISHED = {
  attemptId: 'att-1',
  exam: {
    examId: 'exam-1',
    name: 'Online Examination',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    examCycle: '2026-27',
  },
  student: { name: 'Kavya Rao', rollNumber: null },
  result: {
    totalMarks: 350,
    marksObtained: 276,
    percentage: 78.86,
    percentile: 91.42,
    overallRank: 42,
    categoryRank: 12,
    schoolRank: 3,
    totals: { overall: 1200, category: 300, school: 40 },
    outcome: 'PASS',
    status: 'QUALIFIED',
    publishedAt: '2026-11-15T10:00:00Z',
    evaluationVersion: 1,
  },
  sections: [SECTION],
  qualification: {
    status: 'QUALIFIED',
    nextLevel: 'LEVEL_2',
    nextLevelName: 'Level 2',
    nextExamAvailable: true,
    message: 'Congratulations!',
    nextSteps: ['Review Level 2 exam details'],
    actions: { viewNextLevel: true, improvementPlan: false, registerReattempt: false },
  },
  download: { available: true },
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
  it('reads a published result: exam, student, values, sections and qualification', () => {
    const result = parseStudentResult(wrap(PUBLISHED));
    expect(result.exam).toEqual(PUBLISHED.exam);
    expect(result.student).toEqual({ name: 'Kavya Rao', rollNumber: null });
    expect(result.result).toMatchObject({
      totalMarks: 350,
      marksObtained: 276,
      percentile: 91.42,
      overallRank: 42,
      categoryRank: 12,
      schoolRank: 3,
      totals: { overall: 1200, category: 300, school: 40 },
      outcome: 'PASS',
      status: 'QUALIFIED',
    });
    expect(result.sections).toEqual([SECTION]);
    expect(result.qualification.actions.viewNextLevel).toBe(true);
    expect(result.download.available).toBe(true);
  });

  it('keeps missing ranks, percentile and averages as null instead of inventing one', () => {
    const result = parseStudentResult(
      wrap({
        ...PUBLISHED,
        result: {
          ...PUBLISHED.result,
          percentile: null,
          categoryRank: null,
          schoolRank: undefined,
          totals: {},
        },
        sections: [
          {
            ...SECTION,
            averageScore: null,
            topperScore: null,
            differenceFromAverage: null,
            differenceFromTopper: undefined,
          },
        ],
      }),
    );
    expect(result.result).toMatchObject({
      percentile: null,
      categoryRank: null,
      schoolRank: null,
      totals: { overall: null, category: null, school: null },
    });
    expect(result.sections?.[0]).toMatchObject({
      averageScore: null,
      topperScore: null,
      differenceFromAverage: null,
      differenceFromTopper: null,
    });
  });

  it('tells sections that were not sent (lazy loading) from an exam without sections', () => {
    const { sections: _omitted, ...withoutSections } = PUBLISHED;
    expect(parseStudentResult(wrap(withoutSections)).sections).toBeNull();
    expect(parseStudentResult(wrap({ ...PUBLISHED, sections: [] })).sections).toEqual([]);
    expect(parseResultSections(wrap({ attemptId: 'att-1', sections: [SECTION] }))).toEqual([
      SECTION,
    ]);
  });

  it('offers only actions and downloads the backend explicitly allows', () => {
    const result = parseStudentResult(
      wrap({
        ...PUBLISHED,
        qualification: { ...PUBLISHED.qualification, actions: { viewNextLevel: 'yes' } },
        download: undefined,
      }),
    );
    expect(result.qualification.actions).toEqual({
      viewNextLevel: false,
      improvementPlan: false,
      registerReattempt: false,
    });
    expect(result.download.available).toBe(false);
  });

  it('refuses a broken response instead of showing a guess', () => {
    const broken = [
      { ...PUBLISHED, result: { ...PUBLISHED.result, marksObtained: undefined } },
      { ...PUBLISHED, result: { ...PUBLISHED.result, outcome: 'MAYBE' } },
      { ...PUBLISHED, result: { ...PUBLISHED.result, status: 'DONE' } },
      { ...PUBLISHED, result: { ...PUBLISHED.result, percentage: 130 } },
      { ...PUBLISHED, result: { ...PUBLISHED.result, marksObtained: 400 } },
      { ...PUBLISHED, result: { ...PUBLISHED.result, totalMarks: 0 } },
      { ...PUBLISHED, result: { ...PUBLISHED.result, overallRank: 0 } },
      { ...PUBLISHED, sections: [{ sectionId: 's' }] },
      { ...PUBLISHED, sections: [{ ...SECTION, marksObtained: 60 }] },
      { ...PUBLISHED, qualification: { ...PUBLISHED.qualification, status: 'MAYBE' } },
      { ...PUBLISHED, exam: undefined },
      // The old waiting shape is not a result.
      { attemptId: 'att-1', evaluationStatus: 'PROCESSING', message: 'Please wait.' },
    ];
    for (const data of broken) {
      expect(() => parseStudentResult(wrap(data))).toThrow(ApiError);
    }
  });
});

describe('re-attempt eligibility parser', () => {
  it('reads an eligible answer with the exam, attempts and fee', () => {
    const data = {
      eligible: true,
      reason: null,
      message: 'You can re-attempt this exam after paying the re-attempt fee.',
      exam: {
        examId: 'exam-1',
        name: 'Online Examination',
        level: 'LEVEL_1',
        levelName: 'Level 1',
        examCycle: null,
        startsAt: '2026-12-01T03:30:00Z',
        endsAt: '2026-12-31T12:30:00Z',
      },
      attempts: { used: 1, max: 2, remaining: 1 },
      fee: { required: true, amount: 250, currency: 'INR', paid: false },
    };
    expect(parseReattemptEligibility(wrap(data))).toEqual(data);
  });

  it('reads a refusal without an exam and rejects an unknown reason', () => {
    expect(
      parseReattemptEligibility(
        wrap({
          eligible: false,
          reason: 'NO_LEVEL_1_ATTEMPT',
          message: 'You have not completed a Level 1 exam yet.',
          exam: null,
          attempts: null,
          fee: null,
        }),
      ),
    ).toMatchObject({ eligible: false, reason: 'NO_LEVEL_1_ATTEMPT', exam: null, fee: null });
    expect(() =>
      parseReattemptEligibility(
        wrap({ eligible: false, reason: 'BECAUSE', message: 'x', exam: null }),
      ),
    ).toThrow(ApiError);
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
