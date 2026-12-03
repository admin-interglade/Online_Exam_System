import { describe, expect, it } from 'vitest';

import { validateDateRange } from '@/components/inputs/date-range';

import { buildDrillDown, drillDown, type DrillDownDestinations } from './drill-down';
import { readRange } from './use-dashboard-range';

const BUILT: DrillDownDestinations = {
  schools: '/app/schools',
  students: '/app/students',
  registrations: '/app/registrations',
  payments: '/app/payments',
  exams: '/app/exams',
  examDetails: '/app/exams/:id',
  proctoringReview: '/app/proctoring/review',
  bulkUploads: null,
  systemAlerts: null,
};

describe('dashboard drill-down', () => {
  it('links nowhere while the destination pages do not exist', () => {
    expect(
      drillDown('payments', { from: '2026-12-01', to: '2026-12-03', group: 'PAID' }),
    ).toBeNull();
    expect(drillDown('examDetails', { id: 'e1' })).toBeNull();
  });

  it('carries the date range and status filters to a built destination', () => {
    expect(
      buildDrillDown(BUILT, 'payments', { from: '2026-12-01', to: '2026-12-03', group: 'PENDING' }),
    ).toBe('/app/payments?from=2026-12-01&to=2026-12-03&group=PENDING');
    expect(buildDrillDown(BUILT, 'students', { categoryId: undefined })).toBe('/app/students');
    expect(buildDrillDown(BUILT, 'examDetails', { id: 'a b' })).toBe('/app/exams/a%20b');
    expect(buildDrillDown(BUILT, 'bulkUploads', {})).toBeNull();
  });
});

describe('dashboard date range', () => {
  it('reads only a complete, ordered range from the URL', () => {
    expect(readRange(new URLSearchParams('from=2026-12-01&to=2026-12-03'))).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
    });
    for (const query of ['from=2026-12-01', 'from=2026-12-03&to=2026-12-01', 'from=x&to=y']) {
      expect(readRange(new URLSearchParams(query))).toBeNull();
    }
  });

  it('validates a custom range before it is applied', () => {
    expect(validateDateRange({ from: '2026-12-01', to: null })).toMatchObject({ ok: false });
    expect(validateDateRange({ from: '2026-12-03', to: '2026-12-01' })).toEqual({
      ok: false,
      message: 'The end date cannot be earlier than the start date.',
    });
    expect(validateDateRange({ from: '2025-01-01', to: '2026-01-02' }, 366)).toMatchObject({
      ok: false,
    });
    expect(validateDateRange({ from: '2026-12-03', to: '2026-12-03' }, 366)).toEqual({
      ok: true,
      range: { from: '2026-12-03', to: '2026-12-03' },
    });
  });
});
