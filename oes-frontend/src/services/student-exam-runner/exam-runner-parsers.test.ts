import { describe, expect, it } from 'vitest';

import { attempt, attemptJson, standing } from '@/features/student-exam-runner/test-support';
import { ApiError } from '@/services/api/api-error';

import {
  parseAttempt,
  parseNavigate,
  parseProctorBatch,
  parseProctorRecorded,
  parseResume,
  parseSaveAnswer,
  parseStatus,
  parseSubmissionReceipt,
  parseSubmissionSummary,
  parseSubmit,
  parseSync,
} from './exam-runner-parsers';

describe('parseAttempt', () => {
  it('reads sections, questions, statuses and the clock', () => {
    const data = parseAttempt(attemptJson());
    expect(data.questions).toHaveLength(4);
    expect(data.sections.map((section) => section.name)).toEqual(['Section 1', 'Section 2']);
    expect(data.warningThresholdsSeconds).toEqual([600, 300, 60]);
    expect(data.navigationMode).toBe('FREE');
    expect(data.questions[0]?.answer).toBeNull();
  });

  it('reads a saved answer as an option or as text', () => {
    const json = attemptJson();
    const questions = json.data.questions;
    questions[0] = { ...questions[0]!, answer: { optionId: 'q-1-a' }, status: 'ANSWERED' };
    questions[1] = {
      ...questions[1]!,
      questionType: 'NUMERIC',
      options: [],
      answer: { text: '12.5' },
      status: 'ANSWERED',
    };
    const data = parseAttempt(json);
    expect(data.questions[0]?.answer).toEqual({ optionId: 'q-1-a' });
    expect(data.questions[1]?.answer).toEqual({ text: '12.5' });
  });

  it('accepts closed question stubs in a sequential exam', () => {
    const json = attemptJson();
    json.data.questions[2] = {
      ...json.data.questions[2]!,
      accessible: false,
      questionText: null,
      options: [],
    };
    expect(parseAttempt(json).questions[2]?.accessible).toBe(false);
  });

  it('rejects an open question without text or a choice question without choices', () => {
    const noText = attemptJson();
    noText.data.questions[0] = { ...noText.data.questions[0]!, questionText: null };
    expect(() => parseAttempt(noText)).toThrow(ApiError);
    const noOptions = attemptJson();
    noOptions.data.questions[0] = { ...noOptions.data.questions[0]!, options: [] };
    expect(() => parseAttempt(noOptions)).toThrow(ApiError);
  });

  it('rejects an unknown palette status, a missing clock and a running attempt with no questions', () => {
    const badStatus = attemptJson();
    badStatus.data.questions[0] = {
      ...badStatus.data.questions[0]!,
      status: 'WEIRD' as never,
    };
    expect(() => parseAttempt(badStatus)).toThrow(ApiError);
    const noClock = attemptJson();
    (noClock.data as { serverTime?: string }).serverTime = undefined;
    expect(() => parseAttempt(noClock)).toThrow(ApiError);
    const empty = attemptJson();
    empty.data.questions = [];
    expect(() => parseAttempt(empty)).toThrow(ApiError);
  });

  it('accepts a finished attempt that carries no questions', () => {
    const json = attemptJson();
    json.data.status = 'SUBMITTED';
    json.data.questions = [];
    json.data.sections = [];
    expect(parseAttempt(json).status).toBe('SUBMITTED');
  });
});

describe('the small responses', () => {
  it('reads status, navigate, save and submit', () => {
    expect(
      parseStatus({
        data: {
          attemptId: 'a',
          status: 'IN_PROGRESS',
          serverTime: '2026-12-12T10:00:00Z',
          remainingTimeSeconds: 10,
          expiresAt: '2026-12-12T10:00:10Z',
          submittedAt: null,
          autoSubmitted: false,
          totals: { questions: 4, answered: 1, markedForReview: 0, notVisited: 2 },
        },
      }).remainingTimeSeconds,
    ).toBe(10);
    expect(
      parseNavigate({
        data: {
          questionId: 'q',
          status: 'NOT_ANSWERED',
          currentSectionId: 'section-1',
          sectionChanged: false,
          serverTime: 'x',
          remainingTimeSeconds: 1,
        },
      }).status,
    ).toBe('NOT_ANSWERED');
    expect(
      parseSaveAnswer({
        data: { questionId: 'q', status: 'ANSWERED', markedForReview: false, savedAt: 'x' },
      }).remainingTimeSeconds,
    ).toBeNull();
    expect(
      parseSubmit({
        data: {
          attemptId: 'a',
          submissionId: 'sub',
          receiptNumber: 'REC-2026-000001',
          submissionType: 'TIMEOUT',
          status: 'AUTO_SUBMITTED',
          submittedAt: 'x',
          autoSubmitted: true,
          answeredCount: 1,
          unansweredCount: 3,
          markedForReviewCount: 0,
        },
      }).autoSubmitted,
    ).toBe(true);
  });

  it('rejects a broken submit', () => {
    expect(() => parseSubmit({ data: { attemptId: 'a', status: 'IN_PROGRESS' } })).toThrow(
      ApiError,
    );
  });
});

describe('recovery responses', () => {
  it('reads answer versions and resume counters, defaulting them for an older backend', () => {
    const json = attemptJson();
    expect(parseAttempt(json).questions[0]).toMatchObject({ serverVersion: 0, clientVersion: 0 });
    expect(
      parseAttempt({ data: { ...json.data, resumeCount: undefined, maxResumes: undefined } })
        .resumeCount,
    ).toBeNull();
    json.data.questions[0] = { ...json.data.questions[0]!, serverVersion: 5, clientVersion: 4 };
    const withVersions = parseAttempt({
      data: { ...json.data, resumeCount: 2, maxResumes: 5 },
    });
    expect(withVersions.questions[0]).toMatchObject({ serverVersion: 5, clientVersion: 4 });
    expect(withVersions).toMatchObject({ resumeCount: 2, maxResumes: 5 });
  });

  it('reads the saved answer with its versions', () => {
    const saved = parseSaveAnswer({
      data: {
        attemptId: 'a',
        questionId: 'q',
        answer: { optionId: 'o' },
        status: 'ANSWERED',
        markedForReview: false,
        serverVersion: 5,
        clientVersion: 4,
        savedAt: '2026-12-12T10:00:00Z',
      },
    });
    expect(saved).toMatchObject({ answer: { optionId: 'o' }, serverVersion: 5, clientVersion: 4 });
  });

  it('reads a bulk sync result with synced and failed answers', () => {
    const result = parseSync({
      data: {
        synced: [
          { questionId: 'q1', serverVersion: 5, status: 'SYNCED' },
          {
            questionId: 'q2',
            serverVersion: 3,
            clientVersion: 2,
            status: 'DUPLICATE',
            answerStatus: 'ANSWERED',
          },
        ],
        failed: [
          {
            questionId: 'q3',
            code: 'STALE_ANSWER_VERSION',
            serverVersion: 7,
            answer: { optionId: 'o' },
          },
          { questionId: 'q4', code: 'INVALID_ANSWER' },
        ],
        remainingTimeSeconds: 900,
        serverTime: '2026-12-12T10:00:00Z',
      },
    });
    expect(result.synced.map((item) => [item.questionId, item.status])).toEqual([
      ['q1', 'SYNCED'],
      ['q2', 'DUPLICATE'],
    ]);
    expect(result.failed[0]).toMatchObject({ code: 'STALE_ANSWER_VERSION', hasServerAnswer: true });
    expect(result.failed[1]).toMatchObject({ hasServerAnswer: false, answer: null });
  });

  it('rejects a sync result with an unknown status', () => {
    expect(() =>
      parseSync({
        data: { synced: [{ questionId: 'q', serverVersion: 1, status: 'MAYBE' }], failed: [] },
      }),
    ).toThrow(ApiError);
  });

  it('reads the resume result and refuses a broken one', () => {
    const base = {
      attemptId: 'a',
      resumeAllowed: true,
      sessionId: 'session-1234',
      sessionStatus: 'RESUMED',
      resumeCount: 2,
      maxResumes: 5,
      resumesRemaining: 3,
      serverTime: '2026-12-12T10:35:00Z',
      expiresAt: '2026-12-12T11:00:00Z',
      remainingTimeSeconds: 1500,
      lastSavedAt: '2026-12-12T10:30:10Z',
    };
    expect(parseResume({ data: base })).toMatchObject({ sessionStatus: 'RESUMED', resumeCount: 2 });
    expect(() => parseResume({ data: { ...base, sessionStatus: 'GONE' } })).toThrow(ApiError);
    expect(() => parseResume({ data: { ...base, resumeAllowed: false } })).toThrow(ApiError);
    expect(() => parseResume({ data: { ...base, remainingTimeSeconds: undefined } })).toThrow(
      ApiError,
    );
  });
});

describe('submission responses', () => {
  const submit = {
    attemptId: 'a',
    submissionId: 'sub-1',
    receiptNumber: 'REC-2026-000001',
    submissionType: 'PROCTOR_FORCED',
    status: 'FORCED_SUBMITTED',
    submittedAt: '2026-12-12T10:00:00Z',
    autoSubmitted: true,
    answeredCount: 1,
    unansweredCount: 2,
    markedForReviewCount: 0,
  };

  it('reads a forced submission and its identifiers', () => {
    expect(parseSubmit({ data: submit })).toMatchObject({
      status: 'FORCED_SUBMITTED',
      submissionType: 'PROCTOR_FORCED',
      submissionId: 'sub-1',
      receiptNumber: 'REC-2026-000001',
    });
  });

  it('rejects a submit without a submission id, receipt number or type', () => {
    for (const field of ['submissionId', 'receiptNumber', 'submissionType']) {
      expect(() => parseSubmit({ data: { ...submit, [field]: undefined } })).toThrow(ApiError);
    }
    expect(() => parseSubmit({ data: { ...submit, submissionType: 'ADMIN' } })).toThrow(ApiError);
  });

  const summary = {
    attemptId: 'a',
    status: 'IN_PROGRESS',
    totalQuestions: 35,
    answered: 30,
    unanswered: 5,
    markedForReview: 3,
    answeredAndMarked: 2,
    remainingTimeSeconds: 420,
    serverTime: '2026-12-12T10:00:00Z',
    canSubmit: true,
  };

  it('reads the submission summary', () => {
    expect(parseSubmissionSummary({ data: summary })).toMatchObject({
      totalQuestions: 35,
      answered: 30,
      answeredAndMarked: 2,
      canSubmit: true,
    });
  });

  it('rejects a summary with a missing count or flag', () => {
    expect(() => parseSubmissionSummary({ data: { ...summary, answered: undefined } })).toThrow(
      ApiError,
    );
    expect(() => parseSubmissionSummary({ data: { ...summary, canSubmit: 'yes' } })).toThrow(
      ApiError,
    );
  });

  const receipt = {
    receiptNumber: 'REC-2026-000001',
    submissionId: 'sub-1',
    attemptId: 'a',
    submissionType: 'MANUAL',
    submittedAt: '2026-12-12T10:00:00Z',
    status: 'SUBMITTED',
    studentName: 'Kavya Rao',
    examName: 'Level 1',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    examCycle: null,
    totalQuestions: 35,
    answered: 30,
    unanswered: 5,
    markedForReview: 3,
    resultStatus: 'PENDING_REVIEW',
    generatedAt: null,
  };

  it('reads a receipt and never reads marks', () => {
    const parsed = parseSubmissionReceipt({
      data: { ...receipt, marksObtained: 20, outcome: 'PASS' },
    });
    expect(parsed).toMatchObject({
      receiptNumber: 'REC-2026-000001',
      resultStatus: 'PENDING_REVIEW',
    });
    expect(JSON.stringify(parsed)).not.toMatch(/marksObtained|outcome/);
  });

  it('rejects a receipt without its number', () => {
    expect(() =>
      parseSubmissionReceipt({ data: { ...receipt, receiptNumber: undefined } }),
    ).toThrow(ApiError);
  });

  it('reads the status a proctor event answered with, when the attempt ended', () => {
    expect(parseProctorRecorded({ data: { recorded: true } })).toEqual({
      recorded: true,
      attemptStatus: null,
      duplicate: false,
      standing: null,
      actions: [],
      paused: false,
    });
    expect(
      parseProctorRecorded({ data: { recorded: true, attemptStatus: 'FORCED_SUBMITTED' } }),
    ).toMatchObject({ recorded: true, attemptStatus: 'FORCED_SUBMITTED' });
    expect(() => parseProctorRecorded({ data: { recorded: true, attemptStatus: 'X' } })).toThrow(
      ApiError,
    );
  });

  it('reads what the server did with each event of a batch, and the standing', () => {
    const answer = {
      results: [
        { eventId: 'pe-1', status: 'STORED', reason: null, severity: 'WARNING', violation: true },
        { eventId: 'pe-2', status: 'DUPLICATE', reason: null, severity: null, violation: false },
      ],
      attemptStatus: 'IN_PROGRESS',
      late: false,
      violationCount: 3,
      maxViolations: 5,
      flagAfter: 3,
      policyEnabled: true,
      action: 'FLAG_FOR_REVIEW',
    };
    expect(parseProctorBatch({ data: answer })).toEqual({
      results: [
        { eventId: 'pe-1', status: 'STORED', violation: true },
        { eventId: 'pe-2', status: 'DUPLICATE', violation: false },
      ],
      attemptStatus: 'IN_PROGRESS',
      late: false,
      standing: {
        violationCount: 3,
        maxViolations: 5,
        flagAfter: 3,
        policyEnabled: true,
        action: 'FLAG_FOR_REVIEW',
      },
      actions: [],
      paused: false,
    });
    // What the violation rules did (docs/proctoring-rules-api.md).
    expect(
      parseProctorBatch({
        data: {
          ...answer,
          actions: [{ action: 'PAUSE', message: 'Paused for review.' }],
          paused: true,
        },
      }),
    ).toMatchObject({
      actions: [{ action: 'PAUSE', message: 'Paused for review.' }],
      paused: true,
    });
    expect(() =>
      parseProctorBatch({ data: { ...answer, actions: [{ action: 'EXPLODE', message: 'x' }] } }),
    ).toThrow(ApiError);
    expect(() =>
      parseProctorBatch({
        data: { ...answer, results: [{ eventId: 'pe-1', status: 'LOST', violation: true }] },
      }),
    ).toThrow(ApiError);
  });

  it('reads the server’s violation count and policy with a proctor event', () => {
    const answer = {
      recorded: true,
      duplicate: true,
      violation: true,
      violationCount: 2,
      maxViolations: 5,
      flagAfter: 3,
      policyEnabled: true,
      action: 'FORCE_SUBMIT',
      severity: 'WARNING',
    };
    expect(parseProctorRecorded({ data: answer })).toEqual({
      recorded: true,
      attemptStatus: null,
      duplicate: true,
      standing: {
        violation: true,
        violationCount: 2,
        maxViolations: 5,
        flagAfter: 3,
        policyEnabled: true,
        action: 'FORCE_SUBMIT',
      },
      actions: [],
      paused: false,
    });
    expect(() => parseProctorRecorded({ data: { ...answer, action: 'BAN' } })).toThrow(ApiError);
    // 0: the attempt's violation rules set no violation limit.
    expect(
      parseProctorRecorded({ data: { ...answer, maxViolations: 0, flagAfter: 0 } }),
    ).toMatchObject({ standing: { maxViolations: 0, flagAfter: 0 } });
    expect(() => parseProctorRecorded({ data: { ...answer, violationCount: -1 } })).toThrow(
      ApiError,
    );
  });

  it('reads the attempt’s proctoring policy, or none from an older backend', () => {
    const json = attemptJson(attempt({ proctoringEnabled: true }));
    expect(parseAttempt(json).proctoringPolicy).toBeNull();
    const withPolicy = attemptJson(
      attempt({ proctoringEnabled: true, proctoringPolicy: standing({ violationCount: 2 }) }),
    );
    expect(parseAttempt(withPolicy).proctoringPolicy).toEqual(standing({ violationCount: 2 }));
  });

  it('reads the recorded submission of a finished attempt, or none', () => {
    const json = attemptJson();
    expect(parseAttempt(json).submission).toBeNull();
    const finished = {
      data: {
        ...json.data,
        status: 'FORCED_SUBMITTED',
        questions: [],
        sections: [],
        submission: {
          submissionId: 'sub-1',
          receiptNumber: 'REC-2026-000001',
          submissionType: 'PROCTOR_FORCED',
          submittedAt: '2026-12-12T10:00:00Z',
          answered: 1,
          unanswered: 3,
          markedForReview: 0,
        },
      },
    };
    expect(parseAttempt(finished).submission).toMatchObject({ submissionType: 'PROCTOR_FORCED' });
  });
});
