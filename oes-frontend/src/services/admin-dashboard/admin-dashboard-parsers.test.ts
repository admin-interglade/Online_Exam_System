import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseDashboardOverview,
  parsePaymentsSummary,
  parseProctoringSummary,
  parseStudentsSummary,
} from './admin-dashboard-parsers';

const period = { from: '2026-11-30', to: '2026-12-03' };

describe('admin dashboard parsers', () => {
  it('reads the overview and keeps only known widgets', () => {
    const overview = parseDashboardOverview({
      data: {
        generatedAt: '2026-12-03T06:00:00.000Z',
        timeZone: 'Asia/Kolkata',
        today: { from: '2026-12-03', to: '2026-12-03' },
        currentWeek: period,
        maxRangeDays: 366,
        widgets: {
          payments: { available: true, reason: null, supportsDateRange: true },
          bulkUploads: { available: false, reason: 'NOT_IMPLEMENTED', supportsDateRange: false },
          somethingNew: { available: true, reason: null, supportsDateRange: false },
        },
      },
    });
    expect(overview.widgets).toEqual({
      payments: { available: true, reason: null, supportsDateRange: true },
      bulkUploads: { available: false, reason: 'NOT_IMPLEMENTED', supportsDateRange: false },
    });
    expect(overview.currentWeek).toEqual(period);
  });

  it('turns a missing or invalid count into an error, never a zero', () => {
    const base = {
      generatedAt: '2026-12-03T06:00:00.000Z',
      pendingReview: 3,
      attemptsAffected: 2,
      examsAffected: 1,
      oldestPendingAt: null,
    };
    expect(parseProctoringSummary({ data: base }).pendingReview).toBe(3);
    for (const pendingReview of [undefined, null, '3', -1, 1.5]) {
      expect(() => parseProctoringSummary({ data: { ...base, pendingReview } })).toThrow(ApiError);
    }
    expect(() => parseProctoringSummary(base)).toThrow(ApiError);
  });

  it('keeps payment statuses as the backend sends them, and rejects unknown groups', () => {
    const payload = {
      data: {
        generatedAt: '2026-12-03T06:00:00.000Z',
        timeZone: 'Asia/Kolkata',
        range: period,
        total: 2,
        byStatus: [
          {
            status: 'ON_HOLD',
            group: 'PENDING',
            count: 2,
            amounts: [{ currency: 'INR', amount: '10.00' }],
          },
        ],
        byGroup: [
          {
            group: 'PENDING',
            statuses: ['ON_HOLD'],
            count: 2,
            amounts: [{ currency: 'INR', amount: '10.00' }],
          },
        ],
      },
    };
    expect(parsePaymentsSummary(payload).byStatus[0]?.status).toBe('ON_HOLD');
    const badGroup = structuredClone(payload);
    (badGroup.data.byGroup[0] as { group: string }).group = 'MAYBE';
    expect(() => parsePaymentsSummary(badGroup)).toThrow(ApiError);
  });

  it('reads students by category and school with optional city', () => {
    const summary = parseStudentsSummary({
      data: {
        generatedAt: '2026-12-03T06:00:00.000Z',
        schools: { total: 2, active: 1 },
        students: {
          total: 3,
          pendingCategoryReview: 1,
          atUnlistedSchool: 0,
          byAccountStatus: [{ status: 'ACTIVE', count: 3 }],
        },
        byCategory: [{ categoryId: 'c1', code: 'JR', name: 'Junior', isActive: true, count: 2 }],
        bySchool: {
          items: [{ schoolId: 's1', name: 'North', city: null, isActive: true, count: 3 }],
          remainingSchools: 1,
          remainingStudents: 0,
        },
      },
    });
    expect(summary.bySchool.items[0]).toEqual({
      schoolId: 's1',
      name: 'North',
      city: null,
      isActive: true,
      count: 3,
    });
  });
});
