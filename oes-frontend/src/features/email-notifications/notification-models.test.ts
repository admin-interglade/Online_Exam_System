import { describe, expect, it } from 'vitest';

import { DEFAULT_QUERY, hasFilters, readQuery, writeQuery } from './list-model';
import { buildTimeline, formatDateTime, STATUS_LABEL } from './notification-labels';

describe('email notification list model', () => {
  it('round-trips every filter through the URL', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: 'EN-12',
      eventType: 'PAYMENT_SUCCESS',
      recipient: 'asha@',
      status: 'BOUNCED' as const,
      from: '2026-12-01',
      to: '2026-12-07',
      referenceModule: 'payments',
      referenceId: 'pay-9',
      page: 2,
      pageSize: 50,
      sort: { field: 'sentAt' as const, direction: 'asc' as const },
    };
    expect(readQuery(writeQuery(query))).toEqual(query);
    expect(hasFilters(query)).toBe(true);
    expect(writeQuery(DEFAULT_QUERY).toString()).toBe('');
  });

  it('drops unknown statuses, malformed days and a range that ends before it starts', () => {
    expect(readQuery(new URLSearchParams('status=OPENED&from=07-12-2026&page=0'))).toEqual(
      DEFAULT_QUERY,
    );
    const query = readQuery(new URLSearchParams('from=2026-12-07&to=2026-12-01'));
    expect(query.from).toBe('2026-12-07');
    expect(query.to).toBeNull();
  });
});

describe('email notification labels', () => {
  it('has a clear label for every delivery status', () => {
    expect(STATUS_LABEL).toEqual({
      QUEUED: 'Queued',
      PROCESSING: 'Sending',
      SENT: 'Sent',
      DELIVERED: 'Delivered',
      BOUNCED: 'Bounced',
      FAILED: 'Failed',
      CANCELLED: 'Cancelled',
    });
  });

  it('formats in the organization time zone and tolerates missing values', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not a date', 'Asia/Kolkata')).toBe('—');
    expect(formatDateTime('2026-12-07T06:30:00.000Z', 'Asia/Kolkata')).toMatch(/7 Dec 2026.*12:00/);
  });

  it('merges attempts and status changes oldest first, an attempt before the change it caused', () => {
    const titles = buildTimeline({
      attempts: [
        {
          attemptNumber: 2,
          outcome: 'SENT',
          provider: 'mock',
          providerMessageId: 'msg-2',
          errorCode: null,
          errorMessage: null,
          startedAt: '2026-12-07T06:05:00.000Z',
          finishedAt: '2026-12-07T06:05:01.000Z',
        },
        {
          attemptNumber: 1,
          outcome: 'FAILED',
          provider: 'mock',
          providerMessageId: null,
          errorCode: 'PROVIDER_UNAVAILABLE',
          errorMessage: 'The email provider was unavailable.',
          startedAt: '2026-12-07T06:00:01.000Z',
          finishedAt: '2026-12-07T06:00:02.000Z',
        },
      ],
      statusHistory: [
        {
          fromStatus: 'PROCESSING',
          toStatus: 'SENT',
          source: 'SYSTEM',
          detail: null,
          occurredAt: '2026-12-07T06:05:01.000Z',
        },
        {
          fromStatus: null,
          toStatus: 'QUEUED',
          source: 'SYSTEM',
          detail: null,
          occurredAt: '2026-12-07T06:00:00.000Z',
        },
        {
          fromStatus: 'SENT',
          toStatus: 'DELIVERED',
          source: 'PROVIDER',
          detail: null,
          occurredAt: '2026-12-07T06:06:00.000Z',
        },
      ],
    });
    expect(titles.map((entry) => entry.title)).toEqual([
      'Created as Queued',
      'Delivery attempt 1 failed',
      'Delivery attempt 2 was accepted by the provider',
      'Status changed from Sending to Sent',
      'Status changed from Sent to Delivered',
    ]);
    expect(titles[1]?.details).toContain(
      'Reason: The email provider was unavailable. (PROVIDER_UNAVAILABLE)',
    );
  });
});
