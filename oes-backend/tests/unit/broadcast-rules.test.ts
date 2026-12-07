import { describe, expect, it } from 'vitest';

import {
  channelStatistics,
  deliveryTotals,
  describeInterval,
  inAppStatistics,
  isEditable,
  normalizeIntervals,
  percent,
  splitDueIntervals,
  targetingIssues,
} from '../../src/modules/broadcasts/broadcasts.rules.js';

const ID = '11111111-1111-4111-8111-111111111111';
const none = { schoolIds: [], categoryIds: [], examLevelIds: [] };

describe('broadcast targeting', () => {
  it('needs exactly the list its target type uses', () => {
    expect(targetingIssues({ targetType: 'ALL', ...none })).toEqual([]);
    expect(targetingIssues({ targetType: 'ALL', ...none, schoolIds: [ID] })).toEqual([
      { field: 'schoolIds', issue: 'Not used by this target audience' },
    ]);
    expect(targetingIssues({ targetType: 'SCHOOL', ...none })).toEqual([
      { field: 'schoolIds', issue: 'Select at least one' },
    ]);
    expect(targetingIssues({ targetType: 'CATEGORY', ...none, categoryIds: [ID] })).toEqual([]);
    expect(targetingIssues({ targetType: 'LEVEL', ...none, examLevelIds: [ID] })).toEqual([]);
    expect(
      targetingIssues({ targetType: 'LEVEL', ...none, examLevelIds: [ID], schoolIds: [ID] }),
    ).toHaveLength(1);
  });

  it('needs two dimensions for a combination', () => {
    expect(targetingIssues({ targetType: 'COMBINATION', ...none, schoolIds: [ID] })).toHaveLength(
      1,
    );
    expect(
      targetingIssues({ targetType: 'COMBINATION', ...none, schoolIds: [ID], categoryIds: [ID] }),
    ).toEqual([]);
  });

  it('lets only a scheduled broadcast be changed or cancelled', () => {
    expect(isEditable('SCHEDULED')).toBe(true);
    for (const status of ['PROCESSING', 'COMPLETED', 'CANCELLED', 'FAILED'] as const) {
      expect(isEditable(status)).toBe(false);
    }
  });
});

describe('broadcast statistics', () => {
  it('summarizes a channel with cumulative sent and skipped as not delivered', () => {
    expect(channelStatistics({ QUEUED: 2, SENT: 3, DELIVERED: 4, FAILED: 1, SKIPPED: 5 })).toEqual({
      total: 15,
      queued: 2,
      sent: 7,
      delivered: 4,
      failed: 6,
      skipped: 5,
    });
    expect(inAppStatistics({ UNREAD: 3, READ: 2 })).toEqual({ created: 5, read: 2, unread: 3 });
  });

  it('adds the channels up so that successful + failed + pending = total', () => {
    const { totals } = deliveryTotals({
      EMAIL: { QUEUED: 1, SENT: 1, DELIVERED: 2, FAILED: 1 },
      SMS: { DELIVERED: 1, SKIPPED: 2 },
      IN_APP: { UNREAD: 3, READ: 1 },
    });
    expect(totals).toMatchObject({ total: 12, successful: 8, failed: 3, pending: 1 });
    expect(totals.successful + totals.failed + totals.pending).toBe(totals.total);
    expect(totals.deliveryRate).toBe(66.7);
    expect(totals.failureRate).toBe(25);
    expect(deliveryTotals({ EMAIL: {}, SMS: {}, IN_APP: {} }).totals.deliveryRate).toBeNull();
    expect(percent(1, 0)).toBeNull();
  });
});

describe('exam reminder intervals', () => {
  it('orders distinct intervals longest first', () => {
    expect(normalizeIntervals([2, 24, 2, 72])).toEqual([72, 24, 2]);
  });

  it('sends only the shortest of several due intervals', () => {
    expect(splitDueIntervals([])).toBeNull();
    expect(splitDueIntervals([24])).toEqual({ send: 24, superseded: [] });
    expect(splitDueIntervals([72, 2, 24])).toEqual({ send: 2, superseded: [24, 72] });
  });

  it('describes an interval in days or hours', () => {
    expect(describeInterval(1)).toBe('1 hour');
    expect(describeInterval(5)).toBe('5 hours');
    expect(describeInterval(24)).toBe('1 day');
    expect(describeInterval(72)).toBe('3 days');
  });
});
