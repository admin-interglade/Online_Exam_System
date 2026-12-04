import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseFinancialExports,
  parseSchoolSummaryPreview,
  parseTransactionPreview,
} from './financial-reports-parsers';

const CONTEXT = {
  currency: 'INR',
  period: { from: '2026-11-01', to: '2026-11-30' },
  purpose: 'REGISTRATION_FEE',
  timeZone: 'Asia/Kolkata',
  columns: [
    { key: 'amount', header: 'Transaction amount', kind: 'money', available: true },
    {
      key: 'tax',
      header: 'Tax amount',
      kind: 'money',
      available: false,
      reason: 'NO_TAX_DATA',
      message: 'Payments do not record tax.',
    },
  ],
};

const ROW = {
  paymentId: 'p1',
  gatewayTransactionId: 'txn_1',
  student: { id: 's1', name: 'Asha' },
  school: { id: 'sc1', code: 'SCH-1', name: 'Green Hill' },
  category: null,
  purpose: 'REGISTRATION_FEE',
  paymentMode: 'ONLINE',
  method: 'upi',
  currency: 'INR',
  amount: '1000.00',
  tax: null,
  paidAmount: '1000.00',
  refundedAmount: '0.00',
  netAmount: '1000.00',
  status: 'SUCCEEDED',
  transactionDate: '2026-11-05T04:30:00.000Z',
  paidAt: '2026-11-05T04:30:00.000Z',
  lastRefundAt: null,
  invoiceReference: null,
  settlementReference: null,
};

const TOTALS = {
  count: 1,
  amount: '1000.00',
  paidAmount: '1000.00',
  refundedAmount: '0.00',
  netAmount: '1000.00',
};

describe('financial reports parsers', () => {
  it('reads a transaction preview with unavailable columns', () => {
    const preview = parseTransactionPreview({
      data: {
        ...CONTEXT,
        items: [ROW],
        page: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
        totals: TOTALS,
      },
    });
    expect(preview.items[0]).toMatchObject({ school: { code: 'SCH-1' }, amount: '1000.00' });
    expect(preview.columns[1]).toMatchObject({ available: false, reason: 'NO_TAX_DATA' });
  });

  it('rejects a malformed amount instead of showing zero', () => {
    expect(() =>
      parseTransactionPreview({
        data: {
          ...CONTEXT,
          items: [{ ...ROW, amount: 1000 }],
          page: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
          totals: TOTALS,
        },
      }),
    ).toThrow(ApiError);
  });

  it('reads the school summary and its invoice notice', () => {
    const figures = {
      paymentCount: 1,
      totalAmount: '1000.00',
      collectedCount: 1,
      gross: '1000.00',
      refunds: '0.00',
      net: '1000.00',
      pendingCount: 0,
      pendingAmount: '0.00',
      failedCount: 0,
      failedAmount: '0.00',
    };
    const summary = parseSchoolSummaryPreview({
      data: {
        ...CONTEXT,
        invoices: { available: false, reason: 'NO_INVOICE_DATA', message: 'No invoices.' },
        items: [{ school: null, ...figures }],
        totals: figures,
      },
    });
    expect(summary.items[0]?.school).toBeNull();
    expect(summary.invoices.reason).toBe('NO_INVOICE_DATA');
  });

  it('reads export jobs', () => {
    const [job] = parseFinancialExports({
      data: [
        {
          id: 'e1',
          reference: 'FR-1001',
          reportType: 'TRANSACTIONS',
          format: 'CSV',
          status: 'FAILED',
          progress: 0,
          filters: {},
          period: { from: '2026-11-01', to: '2026-11-30' },
          requestedBy: { id: null, name: null },
          requestedAt: '2026-12-04T10:00:00.000Z',
          startedAt: null,
          completedAt: null,
          expiresAt: null,
          rowCount: null,
          fileName: null,
          sizeBytes: null,
          retryCount: 0,
          error: { code: 'GENERATION_FAILED', message: 'Try again.' },
          downloadAvailable: false,
          canRetry: true,
        },
      ],
    });
    expect(job).toMatchObject({
      reference: 'FR-1001',
      canRetry: true,
      error: { code: 'GENERATION_FAILED' },
    });
  });
});
