import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  amount,
  parseRevenueSummary,
  parseRevenueTransactions,
  unavailable,
} from './organization-revenue-parsers';

const CONTEXT = {
  currency: 'INR',
  period: { from: '2026-11-01', to: '2026-11-30' },
  purpose: 'REGISTRATION_FEE',
  timeZone: 'Asia/Kolkata',
};
const NO_TAX = { available: false, reason: 'NO_TAX_DATA', message: 'Payments do not record tax.' };

describe('revenue parsers', () => {
  it('reads the summary and keeps amounts as exact decimal strings', () => {
    const summary = parseRevenueSummary({
      data: {
        ...CONTEXT,
        gross: '4700.00',
        collectedCount: 5,
        refunds: '300.00',
        refundCount: 2,
        net: '4400.00',
        taxes: NO_TAX,
        undatedRefunds: { count: 0, amount: '0.00' },
      },
    });
    expect(summary).toMatchObject({
      gross: '4700.00',
      net: '4400.00',
      taxes: { reason: 'NO_TAX_DATA' },
    });
  });

  it('rejects a missing or malformed amount instead of showing zero', () => {
    expect(() =>
      parseRevenueSummary({
        data: {
          ...CONTEXT,
          gross: 4700,
          collectedCount: 5,
          refunds: '0.00',
          refundCount: 0,
          net: '0.00',
          taxes: NO_TAX,
          undatedRefunds: { count: 0, amount: '0.00' },
        },
      }),
    ).toThrow(ApiError);
    expect(() => amount('12.5')).toThrow();
    expect(amount('-1000.00')).toBe('-1000.00');
  });

  it('requires unavailable figures to say so explicitly', () => {
    expect(() => unavailable({ available: true })).toThrow();
    expect(unavailable(NO_TAX).reason).toBe('NO_TAX_DATA');
  });

  it('reads a transaction page with nullable references', () => {
    const page = parseRevenueTransactions({
      data: {
        ...CONTEXT,
        items: [
          {
            paymentId: 'p1',
            gatewayTransactionId: null,
            gatewayOrderId: null,
            student: { id: 's1', name: 'Asha Rao' },
            school: null,
            category: null,
            purpose: 'REGISTRATION_FEE',
            payerType: 'INDIVIDUAL',
            paymentMode: 'ONLINE',
            method: 'unknown',
            currency: 'INR',
            amount: '1000.00',
            discount: null,
            tax: null,
            paidAmount: '0.00',
            refundedAmount: '0.00',
            netAmount: '0.00',
            status: 'PENDING',
            statusGroup: 'PENDING',
            transactionDate: '2026-11-08T04:30:00.000Z',
            createdAt: '2026-11-08T04:30:00.000Z',
            paidAt: null,
            lastRefundAt: null,
            settlementDate: null,
          },
        ],
        page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
        totals: {
          count: 1,
          amount: '1000.00',
          paidAmount: '0.00',
          refundedAmount: '0.00',
          netAmount: '0.00',
        },
      },
    });
    expect(page.items[0]).toMatchObject({ school: null, status: 'PENDING', paidAmount: '0.00' });
    expect(page.totals.count).toBe(1);
  });
});
