import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type PastExam, type UpcomingExam } from '@/types/my-exams';

import {
  formatCountdown,
  formatExamDate,
  formatExamTime,
  percentageText,
  resumeErrorText,
  scoreText,
  serverOffsetMs,
  startButtonView,
  windowPhase,
} from './my-exams-model';
import { readQuery } from './use-my-exams-query';

const UPCOMING: UpcomingExam = {
  examId: 'exam-1',
  examName: 'Abacus Championship',
  level: 'LEVEL_1',
  levelName: 'Level 1',
  examDate: '2026-11-15',
  startTime: '10:00:00',
  endTime: '11:00:00',
  timezone: 'Asia/Kolkata',
  startAt: '2026-11-15T04:30:00.000Z',
  endAt: '2026-11-15T05:30:00.000Z',
  durationMinutes: 45,
  slotLabel: null,
  status: 'LIVE',
  registrationStatus: 'REGISTERED',
  eligibilityStatus: 'ELIGIBLE',
  canStart: true,
  action: 'START',
  attemptId: null,
  message: null,
};

describe('countdown and window', () => {
  it('formats as 02d 04h 32m 15s', () => {
    const ms = (((2 * 24 + 4) * 60 + 32) * 60 + 15) * 1000;
    expect(formatCountdown(ms)).toBe('02d 04h 32m 15s');
    expect(formatCountdown(999)).toBe('00d 00h 00m 00s');
    expect(formatCountdown(-5000)).toBe('00d 00h 00m 00s');
  });

  it('places the server-aligned clock before, inside or after the window', () => {
    const start = Date.parse(UPCOMING.startAt);
    const end = Date.parse(UPCOMING.endAt);
    expect(windowPhase(UPCOMING.startAt, UPCOMING.endAt, start - 1)).toBe('BEFORE');
    expect(windowPhase(UPCOMING.startAt, UPCOMING.endAt, start)).toBe('OPEN');
    expect(windowPhase(UPCOMING.startAt, UPCOMING.endAt, end)).toBe('CLOSED');
  });

  it('measures the server clock offset', () => {
    expect(serverOffsetMs('2026-11-15T04:30:10.000Z', Date.parse('2026-11-15T04:30:00.000Z'))).toBe(
      10_000,
    );
    expect(serverOffsetMs('garbage', 0)).toBe(0);
  });
});

describe('the Start button', () => {
  it('is enabled only when the backend offers it and the window is open', () => {
    expect(startButtonView(UPCOMING, 'OPEN')).toEqual({
      label: 'Start Exam',
      kind: 'START',
      enabled: true,
    });
    expect(startButtonView(UPCOMING, 'BEFORE').enabled).toBe(false);
    expect(startButtonView(UPCOMING, 'CLOSED').enabled).toBe(false);
    expect(startButtonView({ ...UPCOMING, canStart: false }, 'OPEN').enabled).toBe(false);
    expect(
      startButtonView(
        { ...UPCOMING, status: 'NOT_ELIGIBLE', canStart: false, action: null },
        'OPEN',
      ).enabled,
    ).toBe(false);
  });

  it('reads Continue Exam for a running attempt', () => {
    const view = startButtonView(
      { ...UPCOMING, status: 'IN_PROGRESS', action: 'CONTINUE', attemptId: 'a-1' },
      'OPEN',
    );
    expect(view).toEqual({ label: 'Continue Exam', kind: 'CONTINUE', enabled: true });
  });
});

describe('formatting', () => {
  it('shows the organization’s day and time without shifting them', () => {
    expect(formatExamDate('2026-11-15')).toBe('15 Nov 2026');
    expect(formatExamDate(null)).toBe('');
    expect(formatExamTime('10:00:00')).toBe('10:00 AM');
    expect(formatExamTime('13:05:00')).toBe('1:05 PM');
    expect(formatExamTime('00:30:00')).toBe('12:30 AM');
  });

  it('shows score and percentage only when the server sent them', () => {
    const past: PastExam = {
      examId: 'e',
      attemptId: 'a',
      attemptNumber: 1,
      examName: 'X',
      level: 'LEVEL_1',
      levelName: 'Level 1',
      examDate: '2026-09-20',
      submittedAt: null,
      score: 82,
      totalMarks: 100,
      percentage: 82,
      resultStatus: 'PUBLISHED',
      qualificationStatus: 'QUALIFIED',
      hasResult: true,
      hasScorecard: true,
    };
    expect(scoreText(past)).toBe('82/100');
    expect(percentageText(past)).toBe('82%');
    expect(scoreText({ ...past, score: null })).toBeNull();
  });
});

describe('errors', () => {
  it('shows the server’s refusal reasons for EXAM_NOT_ELIGIBLE', () => {
    const error = new ApiError('forbidden', {
      status: 403,
      code: 'EXAM_NOT_ELIGIBLE',
      fieldErrors: [{ field: 'SCHEDULE', issue: 'This exam has not started yet.' }],
    });
    expect(resumeErrorText(error)).toBe('This exam has not started yet.');
    expect(resumeErrorText(new ApiError('network'))).toMatch(/connection/);
  });
});

describe('query string', () => {
  it('reads valid values and falls back on anything else', () => {
    expect(
      readQuery(new URLSearchParams('tab=past&page=3&level=LEVEL_2&cycle=2026-27&q=abc')),
    ).toEqual({
      tab: 'past',
      page: 3,
      limit: 10,
      level: 'LEVEL_2',
      examCycle: '2026-27',
      q: 'abc',
    });
    expect(readQuery(new URLSearchParams('tab=all&page=-1&level=x;y&cycle=2026'))).toEqual({
      tab: 'upcoming',
      page: 1,
      limit: 10,
      level: null,
      examCycle: null,
      q: null,
    });
  });
});
