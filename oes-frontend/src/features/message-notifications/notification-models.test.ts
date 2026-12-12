import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  DEFAULT_QUERY,
  filtersOf,
  hasFilters,
  readQuery,
  recipientProblem,
  toSortField,
  writeQuery,
} from './list-model';
import {
  buildTimeline,
  FALLBACK_LABEL,
  formatRate,
  retryFailure,
  STATUS_LABEL,
} from './notification-labels';
import { fallbackEmailPath, MESSAGE_NOTIFICATION_PATHS } from './paths';

describe('notification list URL state', () => {
  it('reads valid filters and drops anything the backend would refuse', () => {
    const query = readQuery(
      new URLSearchParams(
        'status=FAILED&channel=WHATSAPP&eventType=PAYMENT_SUCCESS&provider=mock&recipient=3210&from=2026-12-01&to=2026-12-07&sort=sentAt&page=3&pageSize=50&q=MN-7',
      ),
    );
    expect(query).toEqual({
      q: 'MN-7',
      eventType: 'PAYMENT_SUCCESS',
      channel: 'WHATSAPP',
      status: 'FAILED',
      provider: 'mock',
      recipient: '3210',
      from: '2026-12-01',
      to: '2026-12-07',
      page: 3,
      pageSize: 50,
      sort: { field: 'sentAt', direction: 'asc' },
    });
    expect(
      readQuery(
        new URLSearchParams(
          'status=DONE&channel=PUSH&eventType=a b&from=2026-12-07&to=2026-12-01&sort=-phone&page=0&pageSize=7',
        ),
      ),
    ).toEqual({ ...DEFAULT_QUERY, from: '2026-12-07' });
  });

  it('writes only what differs from the defaults and round-trips', () => {
    expect(writeQuery(DEFAULT_QUERY).toString()).toBe('');
    const query = { ...DEFAULT_QUERY, status: 'FAILED' as const, page: 2 };
    expect(writeQuery(query).toString()).toBe('status=FAILED&page=2');
    expect(readQuery(writeQuery(query))).toEqual(query);
    expect(hasFilters(DEFAULT_QUERY)).toBe(false);
    expect(hasFilters(query)).toBe(true);
    expect(filtersOf({ ...query, q: 'x' })).not.toHaveProperty('q');
    expect(toSortField('sentAt')).toBe('sentAt');
    expect(toSortField('status')).toBe('createdAt');
  });

  it('flags a recipient filter that cannot match', () => {
    expect(recipientProblem('')).toBeUndefined();
    expect(recipientProblem('98765')).toBeUndefined();
    expect(recipientProblem('+91 98765')).toBeUndefined();
    expect(recipientProblem('0b9f6c1e-1c9a-4a53-9b1f-7d2f3c4a5b6c')).toBeUndefined();
    expect(recipientProblem('asha')).toMatch(/digits/);
    expect(recipientProblem('12')).toBe('Enter at least 3 digits.');
  });
});

describe('notification labels', () => {
  it('names every status and fallback status as the specification does', () => {
    expect(STATUS_LABEL).toMatchObject({
      QUEUED: 'Queued',
      SENT: 'Sent',
      DELIVERED: 'Delivered',
      READ: 'Read',
      FAILED: 'Failed',
      EXPIRED: 'Expired',
      REJECTED: 'Rejected',
    });
    expect(FALLBACK_LABEL).toEqual({
      NOT_REQUIRED: 'Not required',
      QUEUED: 'Queued',
      SENT: 'Sent',
      FAILED: 'Failed',
    });
    expect(formatRate(null)).toBe('—');
    expect(formatRate(77.8)).toContain('77.8');
  });

  it('orders attempts and status changes, an attempt before the change it caused', () => {
    const timeline = buildTimeline({
      attempts: [
        {
          attemptNumber: 1,
          outcome: 'FAILED',
          provider: 'mock',
          providerMessageId: null,
          errorCode: 'UNREACHABLE',
          errorMessage: 'Not reachable.',
          startedAt: '2026-12-07T06:00:01.000Z',
          finishedAt: '2026-12-07T06:00:02.000Z',
        },
      ],
      statusHistory: [
        {
          fromStatus: 'QUEUED',
          toStatus: 'FAILED',
          source: 'SYSTEM',
          detail: null,
          occurredAt: '2026-12-07T06:00:02.000Z',
        },
        {
          fromStatus: null,
          toStatus: 'QUEUED',
          source: 'SYSTEM',
          detail: null,
          occurredAt: '2026-12-07T06:00:00.000Z',
        },
      ],
    });
    expect(timeline.map((entry) => entry.title)).toEqual([
      'Created as Queued',
      'Delivery attempt 1 failed',
      'Status changed from Queued to Failed',
    ]);
    expect(timeline[1]?.details).toContain('Reason: Not reachable. (UNREACHABLE)');
  });

  it('explains a refused retry and links a fallback email', () => {
    expect(retryFailure(new ApiError('conflict', { status: 409 }))).toMatch(
      /can no longer be sent again/,
    );
    expect(retryFailure(new ApiError('forbidden', { status: 403 }))).toMatch(/permission/);
    expect(fallbackEmailPath('e-1')).toBe('/app/email-notifications/e-1');
    expect(MESSAGE_NOTIFICATION_PATHS.detail('n-1')).toBe('/app/message-notifications/history/n-1');
  });
});
