import { describe, expect, it } from 'vitest';

import { parseIntegrity, parseReviewQueue } from './proctoring-review-service';

describe('proctoring review parsers', () => {
  it('reads the queue with its pagination', () => {
    const page = parseReviewQueue({
      data: [
        {
          attemptId: 'a1',
          examId: 'e1',
          examTitle: 'Level 1',
          studentId: 's1',
          studentName: 'Kavya Rao',
          status: 'IN_PROGRESS',
          startedAt: '2026-12-12T10:00:00.000Z',
          integrityScore: 42.5,
          reviewStatus: 'FLAGGED',
          flaggedAt: '2026-12-12T10:10:00.000Z',
          paused: { since: '2026-12-12T10:12:00.000Z', reason: 'Paused for review.' },
          appliedActions: 2,
        },
      ],
      meta: { pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 } },
    });
    expect(page.items[0]).toMatchObject({
      integrityScore: 42.5,
      paused: { reason: 'Paused for review.' },
    });
    expect(page.page.totalItems).toBe(1);
  });

  it('reads the integrity with its evaluations and refuses an unknown action', () => {
    const base = {
      attemptId: 'a1',
      examId: 'e1',
      examTitle: 'Level 1',
      studentId: 's1',
      studentName: 'Kavya Rao',
      status: 'FORCED_SUBMITTED',
      integrityScore: 50,
      initialScore: 100,
      reviewStatus: 'FLAGGED',
      flaggedAt: null,
      paused: null,
      pauseCount: 0,
      rulesSource: 'TEMPLATE_RULES',
      rules: { enabled: true, events: [], thresholds: [] },
      violationCount: 5,
      eventCounts: [{ eventType: 'TAB_SWITCH', count: 5, weight: 10, countsAsViolation: true }],
      evaluations: [
        {
          id: 'v1',
          thresholdId: 'tab-final',
          metric: 'EVENT_COUNT',
          eventType: 'TAB_SWITCH',
          thresholdValue: 3,
          observedValue: 3,
          action: 'FINAL_WARNING',
          outcome: 'APPLIED',
          outcomeReason: null,
          message: null,
          triggeringEventId: null,
          scoreAfter: 70,
          evaluatedAt: '2026-12-12T10:05:00.000Z',
        },
      ],
    };
    const integrity = parseIntegrity({ data: base });
    expect(integrity.evaluations[0]?.action).toBe('FINAL_WARNING');
    expect(() =>
      parseIntegrity({
        data: { ...base, evaluations: [{ ...base.evaluations[0], action: 'EXPLODE' }] },
      }),
    ).toThrow();
  });
});
