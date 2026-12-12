import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  backoffDelayMs,
  clockOffsetMs,
  deriveCounts,
  formatClock,
  isNetworkFailure,
  mapRunnerError,
  numericAnswer,
  reachedThreshold,
  remainingSeconds,
  replaceQuestion,
  restrictedSectionMessage,
  staleInfo,
  thresholdMessage,
} from './runner-model';
import { attempt } from './test-support';

const withCode = (code: string, status: number, kind: ConstructorParameters<typeof ApiError>[0]) =>
  new ApiError(kind, { status, code });

describe('palette counts', () => {
  it('counts answered, marked and not visited from the statuses', () => {
    let data = attempt();
    data = replaceQuestion(data, 'q-1', { status: 'ANSWERED' });
    data = replaceQuestion(data, 'q-2', { status: 'ANSWERED_MARKED_FOR_REVIEW' });
    data = replaceQuestion(data, 'q-3', { status: 'MARKED_FOR_REVIEW' });
    expect(data.totals).toEqual({ questions: 4, answered: 2, markedForReview: 2, notVisited: 1 });
    expect(data.sections[0]).toMatchObject({ answeredCount: 2, markedForReviewCount: 1 });
    expect(data.sections[1]).toMatchObject({ answeredCount: 0, markedForReviewCount: 1 });
  });

  it('does not invent structure: sections and questions come from the data', () => {
    const { totals } = deriveCounts([], []);
    expect(totals.questions).toBe(0);
  });
});

describe('the server clock', () => {
  it('learns the offset from the middle of the request', () => {
    const sent = Date.parse('2026-12-12T10:00:00.000Z');
    // The server says 10:00:05 while the browser's clock read 10:00:00 to 10:00:02.
    expect(clockOffsetMs('2026-12-12T10:00:05.000Z', sent, sent + 2000)).toBe(4000);
  });

  it('counts down against the server deadline, whatever the browser clock says', () => {
    const deadline = Date.parse('2026-12-12T10:45:00.000Z');
    const browserNow = Date.parse('2026-12-12T09:00:00.000Z'); // browser an hour behind
    const offset = Date.parse('2026-12-12T10:00:00.000Z') - browserNow;
    expect(remainingSeconds(deadline, browserNow, offset)).toBe(2700);
    expect(remainingSeconds(deadline, deadline + 5000, 0)).toBe(0);
  });

  it('formats the clock and the warnings', () => {
    expect(formatClock(2680)).toBe('00:44:40');
    expect(formatClock(-3)).toBe('00:00:00');
    expect(reachedThreshold(700, [600, 300, 60])).toBeNull();
    expect(reachedThreshold(590, [600, 300, 60])).toBe(600);
    expect(reachedThreshold(59, [600, 300, 60])).toBe(60);
    expect(thresholdMessage(600)).toBe('10 minutes remaining');
    expect(thresholdMessage(60)).toBe('1 minute remaining');
  });
});

describe('error mapping', () => {
  it('treats an ended exam as finished', () => {
    expect(mapRunnerError(withCode('EXAM_TIME_EXPIRED', 409, 'conflict')).kind).toBe('finished');
    expect(mapRunnerError(withCode('EXAM_ALREADY_SUBMITTED', 409, 'conflict')).kind).toBe(
      'finished',
    );
    expect(mapRunnerError(withCode('ATTEMPT_NOT_ACTIVE', 409, 'conflict')).kind).toBe('finished');
  });

  it('separates refused, invalid, missing, signed-out and temporary failures', () => {
    expect(mapRunnerError(withCode('SECTION_ACCESS_DENIED', 403, 'forbidden')).kind).toBe('denied');
    expect(mapRunnerError(withCode('INVALID_ANSWER', 400, 'validation')).kind).toBe('invalid');
    expect(mapRunnerError(withCode('ATTEMPT_NOT_FOUND', 404, 'notFound')).kind).toBe('missing');
    expect(mapRunnerError(new ApiError('unauthorized', { status: 401 })).kind).toBe('signedOut');
    expect(mapRunnerError(new ApiError('network')).kind).toBe('transient');
    expect(mapRunnerError(new ApiError('server', { status: 500 })).kind).toBe('transient');
  });

  it('never shows the backend message', () => {
    const error = new ApiError('server', { status: 500, code: 'SQL_FAILED' });
    expect(mapRunnerError(error).message).not.toMatch(/sql/i);
  });

  it('explains a closed section', () => {
    expect(restrictedSectionMessage(1, 2)).toMatch(/cannot return/);
    expect(restrictedSectionMessage(3, 1)).toMatch(/one after another/);
  });
});

describe('numeric answers', () => {
  it('trims and clears on empty', () => {
    expect(numericAnswer(' 12.5 ')).toEqual({ text: '12.5' });
    expect(numericAnswer('  ')).toBeNull();
  });
});

describe('recovery errors', () => {
  it('knows a stale answer, a taken-over session and the resume refusals', () => {
    expect(mapRunnerError(withCode('STALE_ANSWER_VERSION', 409, 'conflict')).kind).toBe('stale');
    expect(mapRunnerError(withCode('SESSION_REPLACED', 409, 'conflict')).kind).toBe(
      'sessionReplaced',
    );
    for (const code of [
      'MAX_RESUMES_EXCEEDED',
      'RESUME_NOT_ALLOWED',
      'SESSION_ACTIVE_ELSEWHERE',
      'ACTIVE_EXAM_SESSION',
    ]) {
      const mapped = mapRunnerError(
        withCode(
          code,
          code === 'SESSION_ACTIVE_ELSEWHERE' || code === 'ACTIVE_EXAM_SESSION' ? 409 : 403,
          'forbidden',
        ),
      );
      expect(mapped.kind).toBe('resumeBlocked');
      expect(mapped.message.length).toBeGreaterThan(20);
    }
  });

  it('carries the support contact of a resume refusal when the server sent one', () => {
    const error = new ApiError('forbidden', {
      status: 403,
      code: 'MAX_RESUMES_EXCEEDED',
      fieldErrors: [{ field: 'supportContact', issue: 'help@example.org' }],
    });
    expect(mapRunnerError(error).supportContact).toBe('help@example.org');
    expect(mapRunnerError(withCode('MAX_RESUMES_EXCEEDED', 403, 'forbidden')).supportContact).toBe(
      undefined,
    );
  });

  it('reads the server answer and versions of a stale refusal', () => {
    const error = new ApiError('conflict', {
      status: 409,
      code: 'STALE_ANSWER_VERSION',
      errorBody: { serverVersion: 5, clientVersion: 9, answer: { optionId: 'o' } },
    });
    expect(staleInfo(error)).toEqual({
      serverVersion: 5,
      clientVersion: 9,
      answer: { optionId: 'o' },
      hasAnswer: true,
    });
    expect(staleInfo(withCode('STALE_ANSWER_VERSION', 409, 'conflict')).hasAnswer).toBe(false);
    expect(staleInfo(new ApiError('conflict', { errorBody: { answer: null } })).answer).toBeNull();
  });

  it('tells a network failure from a server answer', () => {
    expect(isNetworkFailure(new ApiError('network'))).toBe(true);
    expect(isNetworkFailure(new ApiError('timeout'))).toBe(true);
    expect(isNetworkFailure(new ApiError('server', { status: 503 }))).toBe(false);
  });
});

describe('retry delays', () => {
  it('grow 1 s, 2 s, 4 s … and stop at 30 s', () => {
    const middle = () => 0.5;
    expect([1, 2, 3, 4, 5, 6, 7, 20].map((n) => backoffDelayMs(n, middle))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  it('adds up to 20 % jitter either way', () => {
    expect(backoffDelayMs(3, () => 0)).toBe(3200);
    expect(backoffDelayMs(3, () => 1)).toBe(4800);
  });
});

describe('stale details from the backend', () => {
  it('reads the versions and the JSON answer sent as error details', () => {
    const error = new ApiError('conflict', {
      status: 409,
      code: 'STALE_ANSWER_VERSION',
      fieldErrors: [
        { field: 'serverVersion', issue: '5' },
        { field: 'clientVersion', issue: '9' },
        { field: 'answer', issue: '{"optionId":"o-1"}' },
      ],
    });
    expect(staleInfo(error)).toEqual({
      serverVersion: 5,
      clientVersion: 9,
      answer: { optionId: 'o-1' },
      hasAnswer: true,
    });
    const none = new ApiError('conflict', {
      fieldErrors: [{ field: 'answer', issue: 'null' }],
    });
    expect(staleInfo(none)).toMatchObject({ answer: null, hasAnswer: true });
  });
});
