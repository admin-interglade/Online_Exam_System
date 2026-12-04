import { describe, expect, it } from 'vitest';

import {
  exportRequest,
  reportFilterParams,
} from '@/services/financial-reports/financial-reports-service';

import {
  fromSortState,
  NO_REPORT_FILTERS,
  readReportState,
  toSortState,
  writeReportState,
} from './report-model';

const SCHOOL = '11111111-1111-4111-8111-111111111111';

describe('financial reports URL model', () => {
  it('reads filters, sort and page, ignoring malformed values', () => {
    const state = readReportState(
      new URLSearchParams(
        `from=2026-11-01&to=2026-11-30&schoolId=${SCHOOL}&status=FAILED&sort=-amount&page=3&currency=inr`,
      ),
    );
    expect(state).toMatchObject({
      report: 'TRANSACTIONS',
      sort: '-amount',
      page: 3,
      filters: {
        range: { from: '2026-11-01', to: '2026-11-30' },
        schoolId: SCHOOL,
        status: 'FAILED',
        currency: null,
      },
    });
  });

  it('drops the status filter and unknown sorts on the school summary', () => {
    const state = readReportState(
      new URLSearchParams('report=SCHOOL_PAYMENT_SUMMARY&status=FAILED&sort=-amount&page=0'),
    );
    expect(state).toMatchObject({
      report: 'SCHOOL_PAYMENT_SUMMARY',
      sort: 'schoolName',
      page: 1,
      filters: { status: null },
    });
  });

  it('writes only what differs from the defaults', () => {
    expect(
      writeReportState({
        report: 'TRANSACTIONS',
        filters: { ...NO_REPORT_FILTERS, method: 'upi' },
        sort: '-transactionDate',
        page: 1,
      }).toString(),
    ).toBe('method=upi');
    expect(
      writeReportState({
        report: 'SCHOOL_PAYMENT_SUMMARY',
        filters: { ...NO_REPORT_FILTERS, status: 'FAILED' },
        sort: '-gross',
        page: 2,
      }).toString(),
    ).toBe('report=SCHOOL_PAYMENT_SUMMARY&sort=-gross&page=2');
  });

  it('maps table sort state to API sort text', () => {
    expect(toSortState('-amount')).toEqual({ columnId: 'amount', direction: 'desc' });
    expect(fromSortState('TRANSACTIONS', { columnId: 'status', direction: 'asc' })).toBe('status');
    expect(fromSortState('TRANSACTIONS', null)).toBe('-transactionDate');
  });

  it('builds an export request without an organization id', () => {
    const filters = { ...NO_REPORT_FILTERS, schoolId: SCHOOL, status: 'PENDING' as const };
    expect(reportFilterParams('SCHOOL_PAYMENT_SUMMARY', filters)).toEqual({ schoolId: SCHOOL });
    expect(exportRequest('TRANSACTIONS', 'CSV', filters, '-amount', 'req-1')).toEqual({
      reportType: 'TRANSACTIONS',
      format: 'CSV',
      filters: { schoolId: SCHOOL, status: 'PENDING' },
      sort: '-amount',
      confirmed: true,
      requestId: 'req-1',
    });
  });
});
