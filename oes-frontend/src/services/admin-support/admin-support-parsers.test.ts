import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { parseAttemptTimeline, parseStudentAttempts } from './admin-support-parsers';
import { timelineParams } from './admin-support-service';

const ATTEMPT = {
  attemptId: 'a1',
  examId: 'e1',
  examName: 'Level 1 Junior 2027',
  examLevel: 'LEVEL_1',
  attemptNumber: 1,
  status: 'SUBMITTED',
  startedAt: '2026-12-15T09:02:00Z',
  submittedAt: '2026-12-15T09:52:00Z',
};

const SUMMARY = {
  attemptId: 'a1',
  studentId: 's1',
  examId: 'e1',
  examName: 'Level 1 Junior 2027',
  examLevel: 'LEVEL_1',
  status: 'SUBMITTED',
  startedAt: '2026-12-15T09:02:00Z',
  submittedAt: null,
};

const EVENT = {
  id: 'AUTH:1',
  occurredAt: '2026-12-15T09:00:00Z',
  type: 'LOGIN_SUCCESS',
  status: 'SUCCESS',
  title: 'Login successful',
  description: null,
  correlationId: 'cor_1',
  requestId: 'req_1',
  service: 'oes-api',
  source: 'AUTH',
  metadata: { method: 'password' },
};

const PAGINATION = { page: 1, limit: 50, totalItems: 1, totalPages: 1 };

describe('parseStudentAttempts', () => {
  it('reads the student and the attempts', () => {
    const result = parseStudentAttempts({
      data: {
        student: { studentId: 's1', displayName: 'A. S.', schoolName: 'ABC School' },
        attempts: [ATTEMPT],
      },
    });
    expect(result.student).toEqual({
      studentId: 's1',
      displayName: 'A. S.',
      schoolName: 'ABC School',
      categoryName: null,
    });
    expect(result.attempts[0]?.examLevel).toBe('LEVEL_1');
    expect(result.truncated).toBe(false);
  });

  it('keeps a level and a status it does not know', () => {
    const result = parseStudentAttempts({
      data: {
        student: { studentId: 's1', displayName: 'A. S.' },
        attempts: [{ ...ATTEMPT, examLevel: 'LEVEL_9', status: 'QUARANTINED' }],
        truncated: true,
      },
    });
    expect(result.attempts[0]).toMatchObject({ examLevel: 'LEVEL_9', status: 'QUARANTINED' });
    expect(result.truncated).toBe(true);
  });

  it('treats a missing attempt id as a broken response', () => {
    expect(() =>
      parseStudentAttempts({
        data: {
          student: { studentId: 's1', displayName: 'A. S.' },
          attempts: [{ ...ATTEMPT, attemptId: undefined }],
        },
      }),
    ).toThrow(ApiError);
  });
});

describe('parseAttemptTimeline', () => {
  it('reads the summary, the events, the pagination and the links', () => {
    const result = parseAttemptTimeline({
      data: {
        attempt: SUMMARY,
        items: [EVENT],
        pagination: PAGINATION,
        links: { traceUrl: 'https://traces.example.org/t/1' },
      },
    });
    expect(result.attempt.studentId).toBe('s1');
    expect(result.items[0]).toMatchObject({ type: 'LOGIN_SUCCESS', status: 'SUCCESS' });
    expect(result.pagination).toEqual(PAGINATION);
    expect(result.links.traceUrl).toBe('https://traces.example.org/t/1');
    expect(result.links.logsUrl).toBeNull();
  });

  it('keeps event types and statuses it does not know', () => {
    const result = parseAttemptTimeline({
      data: {
        attempt: SUMMARY,
        items: [{ ...EVENT, type: 'BRAND_NEW_EVENT', status: 'ESCALATED' }],
        pagination: PAGINATION,
      },
    });
    expect(result.items[0]).toMatchObject({ type: 'BRAND_NEW_EVENT', status: 'ESCALATED' });
  });

  it('accepts the project page-size name for the page size', () => {
    const result = parseAttemptTimeline({
      data: {
        attempt: SUMMARY,
        items: [],
        pagination: { page: 2, pageSize: 25, totalItems: 60, totalPages: 3 },
      },
    });
    expect(result.pagination.limit).toBe(25);
  });

  it('keeps only scalar metadata', () => {
    const result = parseAttemptTimeline({
      data: {
        attempt: SUMMARY,
        items: [
          {
            ...EVENT,
            metadata: { count: 3, flag: true, nested: { a: 1 }, list: [1], text: 'ok', none: null },
          },
        ],
        pagination: PAGINATION,
      },
    });
    expect(result.items[0]?.metadata).toEqual({ count: 3, flag: true, text: 'ok', none: null });
  });

  it('treats a missing time, id or count as a broken response', () => {
    const base = { attempt: SUMMARY, items: [EVENT], pagination: PAGINATION };
    expect(() =>
      parseAttemptTimeline({ data: { ...base, items: [{ ...EVENT, occurredAt: 'soon' }] } }),
    ).toThrow(ApiError);
    expect(() =>
      parseAttemptTimeline({ data: { ...base, items: [{ ...EVENT, id: undefined }] } }),
    ).toThrow(ApiError);
    expect(() => parseAttemptTimeline({ data: { ...base, pagination: { page: 1 } } })).toThrow(
      ApiError,
    );
  });
});

describe('timelineParams', () => {
  it('sends only the filters that have a value', () => {
    expect(
      timelineParams({
        attemptId: 'a1',
        page: 2,
        limit: 50,
        from: null,
        to: null,
        eventTypes: [],
      }),
    ).toEqual({ page: '2', limit: '50' });
    expect(
      timelineParams({
        attemptId: 'a1',
        page: 1,
        limit: 25,
        from: '2026-12-15T09:00:00.000Z',
        to: '2026-12-15T10:00:00.000Z',
        eventTypes: ['LOGIN_FAILED', 'PROCTOR_WARNING'],
      }),
    ).toEqual({
      page: '1',
      limit: '25',
      from: '2026-12-15T09:00:00.000Z',
      to: '2026-12-15T10:00:00.000Z',
      eventType: 'LOGIN_FAILED,PROCTOR_WARNING',
    });
  });
});
