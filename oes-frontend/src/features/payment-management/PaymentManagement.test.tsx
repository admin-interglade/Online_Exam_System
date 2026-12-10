import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import {
  adminPaymentService,
  parseAdminPaymentDetails,
  parseAdminPaymentPage,
  parseRevenueReport,
} from '@/services/admin-payments/admin-payment-service';
import { ApiError } from '@/services/api/api-error';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type AdminPaymentDetails, type AdminPaymentSummary } from '@/types/admin-payments';
import { type SessionUser } from '@/types/auth';

import { monthRanges, validateRefund } from './payment-management-model';

const ORG_ADMIN: SessionUser = {
  id: 'org-1',
  displayName: 'Org Admin',
  roles: ['ORGANIZATION_ADMIN'],
  permissions: ['payments:read', 'payments:refund', 'reports:read'],
  dashboard: 'ORGANIZATION_ADMIN',
};

const FAILED: AdminPaymentSummary = {
  paymentId: 'PAY-1001',
  studentId: 'STU-101',
  studentName: 'Kavya Rao',
  amount: 1180,
  currency: 'INR',
  paymentStatus: { known: 'FAILED', raw: 'FAILED' },
  refundStatus: { known: 'NOT_APPLICABLE', raw: 'NOT_APPLICABLE' },
  gatewayTransactionId: null,
  failureReason: 'Payment declined',
  paymentDate: '2026-10-29T10:30:00Z',
  examCycleId: 'CYCLE-01',
  retryAllowed: true,
  refundAllowed: false,
};

const PAID: AdminPaymentSummary = {
  ...FAILED,
  paymentId: 'PAY-2001',
  studentName: 'Arjun Mehta',
  paymentStatus: { known: 'SUCCESS', raw: 'SUCCESS' },
  refundStatus: { known: 'NOT_REFUNDED', raw: 'NOT_REFUNDED' },
  gatewayTransactionId: 'pay_GW2001',
  failureReason: null,
  retryAllowed: false,
  refundAllowed: true,
};

const PAID_DETAILS: AdminPaymentDetails = {
  ...PAID,
  capturedAmount: 1180,
  refundedAmount: 0,
  refundableBalance: 1180,
  attempts: [
    {
      id: 'PAY-1999',
      status: { known: 'FAILED', raw: 'FAILED' },
      amount: 1180,
      gatewayOrderId: 'ORDER-1999',
      gatewayTransactionId: null,
      failureReason: 'Bank timeout',
      at: '2026-10-28T09:00:00Z',
    },
  ],
  statusHistory: [
    { status: 'PAYMENT_CAPTURED', at: '2026-10-29T10:31:00Z', source: 'WEBHOOK', note: null },
  ],
  refunds: [],
};

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(sessionEstablished(ORG_ADMIN));
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('Payment management list', () => {
  it('shows students, payments, statuses, failure reasons and refund state', async () => {
    const fetch = vi
      .spyOn(adminPaymentService, 'fetchPayments')
      .mockResolvedValue({ payments: [FAILED, PAID], total: 2 });
    await renderAt('/app/payments/manage');

    const failed = (await screen.findByText('Kavya Rao')).closest('tr') as HTMLElement;
    expect(failed).toHaveTextContent('STU-101');
    expect(failed).toHaveTextContent('PAY-1001');
    expect(failed).toHaveTextContent('₹1,180.00');
    expect(failed).toHaveTextContent('Failed');
    expect(failed).toHaveTextContent('Payment declined');
    expect(failed).toHaveTextContent('Student can retry');
    expect(failed).toHaveTextContent('Not applicable');
    const paid = screen.getByText('Arjun Mehta').closest('tr') as HTMLElement;
    expect(paid).toHaveTextContent('pay_GW2001');
    expect(paid).toHaveTextContent('Successful');
    expect(fetch).toHaveBeenCalledWith(
      {
        page: 1,
        limit: 10,
        paymentStatus: null,
        refundStatus: null,
        examCycleId: '',
        student: '',
        from: null,
        to: null,
      },
      expect.anything(),
    );
  });

  it('filters by payment status and student', async () => {
    const fetch = vi
      .spyOn(adminPaymentService, 'fetchPayments')
      .mockResolvedValue({ payments: [FAILED], total: 1 });
    const user = userEvent.setup();
    await renderAt('/app/payments/manage');
    await screen.findByText('Kavya Rao');

    await user.click(screen.getByRole('combobox', { name: 'Payment status' }));
    await user.click(await screen.findByRole('option', { name: 'Abandoned' }));
    await user.type(screen.getByRole('searchbox', { name: 'Student' }), 'STU-101');
    await waitFor(() => {
      expect(fetch).toHaveBeenLastCalledWith(
        expect.objectContaining({ paymentStatus: 'ABANDONED', student: 'STU-101', page: 1 }),
        expect.anything(),
      );
    });
  });

  it('offers a refund only for eligible payments', async () => {
    vi.spyOn(adminPaymentService, 'fetchPayments').mockResolvedValue({
      payments: [FAILED, PAID],
      total: 2,
    });
    const user = userEvent.setup();
    await renderAt('/app/payments/manage');
    await screen.findByText('Kavya Rao');

    await user.click(screen.getByRole('button', { name: 'Actions for payment PAY-1001' }));
    expect(await screen.findByRole('menuitem', { name: 'View details' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Initiate refund' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Actions for payment PAY-2001' }));
    expect(await screen.findByRole('menuitem', { name: 'Initiate refund' })).toBeInTheDocument();
  });

  it('shows empty and error states', async () => {
    vi.spyOn(adminPaymentService, 'fetchPayments')
      .mockRejectedValueOnce(new ApiError('validation', { status: 400 }))
      .mockResolvedValue({ payments: [], total: 0 });
    const user = userEvent.setup();
    await renderAt('/app/payments/manage');
    expect(await screen.findByText('The payments could not be loaded.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No payments yet')).toBeInTheDocument();
  });

  it('keeps other roles out', async () => {
    store.dispatch(sessionCleared());
    store.dispatch(
      sessionEstablished({
        ...ORG_ADMIN,
        roles: ['PORTAL_ADMIN'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    const fetch = vi.spyOn(adminPaymentService, 'fetchPayments');
    await renderAt('/app/payments/manage');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Payment details and refunds', () => {
  it('shows amounts, attempts and history, and refunds after confirmation', async () => {
    const fetch = vi
      .spyOn(adminPaymentService, 'fetchPayment')
      .mockResolvedValueOnce(PAID_DETAILS)
      .mockResolvedValue({
        ...PAID_DETAILS,
        refunds: [
          {
            refundId: 'REF-1001',
            amount: 500,
            status: { known: 'PENDING', raw: 'PENDING' },
            reason: 'Registration cancelled',
            gatewayRefundId: null,
            requestedAt: '2026-11-01T10:00:00Z',
            requestedBy: 'Org Admin',
            completedAt: null,
          },
        ],
      });
    const refund = vi.spyOn(adminPaymentService, 'requestRefund').mockResolvedValue({
      refundId: 'REF-1001',
      paymentId: 'PAY-2001',
      amount: 500,
      status: { known: 'PENDING', raw: 'PENDING' },
    });
    const user = userEvent.setup();
    await renderAt('/app/payments/manage/PAY-2001');

    const summary = await screen.findByRole('region', { name: 'Payment summary' });
    expect(within(summary).getByText('Arjun Mehta (STU-101)')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Payment attempts' })).getByText('Bank timeout'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Status history' })).getByText('Payment captured'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Initiate refund' }));
    const dialog = await screen.findByRole('dialog', { name: 'Initiate refund' });
    expect(within(dialog).getByText('Refundable balance').nextElementSibling).toHaveTextContent(
      '₹1,180.00',
    );

    await user.type(within(dialog).getByLabelText(/Refund amount/), '2000');
    await user.click(within(dialog).getByRole('button', { name: 'Review refund' }));
    expect(
      within(dialog).getByText('The amount cannot be more than the refundable balance.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the reason for the refund.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/Refund amount/));
    await user.type(within(dialog).getByLabelText(/Refund amount/), '500');
    await user.type(within(dialog).getByLabelText(/Reason/), 'Registration cancelled');
    await user.click(within(dialog).getByRole('button', { name: 'Review refund' }));
    expect(refund).not.toHaveBeenCalled();

    await user.click(
      await within(dialog).findByRole('button', { name: 'Confirm refund of ₹500.00' }),
    );
    await waitFor(() => {
      expect(refund).toHaveBeenCalledWith('PAY-2001', {
        amount: 500,
        reason: 'Registration cancelled',
        idempotencyKey: expect.stringMatching(/^refund-PAY-2001-[0-9a-f-]{36}$/) as string,
      });
    });
    const done = await screen.findByRole('dialog', { name: 'Refund submitted' });
    expect(within(done).getByText('REF-1001')).toBeInTheDocument();
    expect(within(done).getByText('Processing')).toBeInTheDocument();
    expect(
      within(done).getByText(/complete only when the payment gateway confirms/),
    ).toBeInTheDocument();

    await user.click(within(done).getByRole('button', { name: 'Done' }));
    const refunds = await screen.findByRole('region', { name: 'Refunds' });
    expect(await within(refunds).findByText('Reason: Registration cancelled')).toBeInTheDocument();
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('reuses the idempotency key when retrying after a gateway error (502)', async () => {
    vi.spyOn(adminPaymentService, 'fetchPayment').mockResolvedValue(PAID_DETAILS);
    const refund = vi
      .spyOn(adminPaymentService, 'requestRefund')
      .mockRejectedValueOnce(new ApiError('server', { status: 502 }))
      .mockResolvedValue({
        refundId: 'REF-1002',
        paymentId: 'PAY-2001',
        amount: 100,
        status: { known: 'PENDING', raw: 'PENDING' },
      });
    const user = userEvent.setup();
    await renderAt('/app/payments/manage/PAY-2001');

    await user.click(await screen.findByRole('button', { name: 'Initiate refund' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Refund amount/), '100');
    await user.type(within(dialog).getByLabelText(/Reason/), 'Duplicate payment');
    await user.click(within(dialog).getByRole('button', { name: 'Review refund' }));
    await user.click(await within(dialog).findByRole('button', { name: /Confirm refund/ }));
    expect(await within(dialog).findByText('Refund outcome not confirmed')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Review refund' }));
    await user.click(await within(dialog).findByRole('button', { name: /Confirm refund/ }));
    await screen.findByRole('dialog', { name: 'Refund submitted' });
    const keys = refund.mock.calls.map((call) => call[1].idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('explains a refund the backend rejects (409)', async () => {
    vi.spyOn(adminPaymentService, 'fetchPayment').mockResolvedValue(PAID_DETAILS);
    vi.spyOn(adminPaymentService, 'requestRefund').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const user = userEvent.setup();
    await renderAt('/app/payments/manage/PAY-2001');

    await user.click(await screen.findByRole('button', { name: 'Initiate refund' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Refund amount/), '100');
    await user.type(within(dialog).getByLabelText(/Reason/), 'Duplicate payment');
    await user.click(within(dialog).getByRole('button', { name: 'Review refund' }));
    await user.click(await within(dialog).findByRole('button', { name: /Confirm refund/ }));
    expect(await within(dialog).findByText('Refund not requested')).toBeInTheDocument();
    expect(within(dialog).getByText(/not eligible/)).toBeInTheDocument();
  });

  it('hides Initiate refund for ineligible payments and without payments:refund', async () => {
    vi.spyOn(adminPaymentService, 'fetchPayment').mockResolvedValue({
      ...PAID_DETAILS,
      ...FAILED,
      capturedAmount: null,
      refundedAmount: null,
      refundableBalance: null,
    });
    await renderAt('/app/payments/manage/PAY-1001');
    await screen.findByRole('region', { name: 'Payment summary' });
    expect(screen.getByText('Payment declined')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Initiate refund' })).toBeNull();
  });
});

describe('Revenue report', () => {
  it('shows gross, refunds and net separately for the chosen range', async () => {
    const fetch = vi.spyOn(adminPaymentService, 'fetchRevenue').mockResolvedValue({
      currency: 'INR',
      grossCollections: 1180,
      successfulRefunds: 500,
      netCollections: 680,
      pendingRefunds: 200,
      failedRefunds: 0,
      from: '2026-10-01',
      to: '2026-10-31',
    });
    await renderAt('/app/reports/revenue');

    const summary = await screen.findByRole('region', { name: 'Revenue summary' });
    expect(await within(summary).findByText('₹1,180.00')).toBeInTheDocument();
    expect(within(summary).getByText('₹500.00')).toBeInTheDocument();
    expect(within(summary).getByText('₹680.00')).toBeInTheDocument();
    expect(within(summary).getByText('₹200.00')).toBeInTheDocument();
    expect(
      within(summary).getByText('Not deducted until the gateway confirms'),
    ).toBeInTheDocument();
    const { thisMonth } = monthRanges();
    expect(fetch).toHaveBeenCalledWith(
      { from: thisMonth.from, to: thisMonth.to, examCycleId: '' },
      expect.anything(),
    );
  });

  it('needs reports:read', async () => {
    store.dispatch(sessionCleared());
    store.dispatch(sessionEstablished({ ...ORG_ADMIN, permissions: ['payments:read'] }));
    const fetch = vi.spyOn(adminPaymentService, 'fetchRevenue');
    await renderAt('/app/reports/revenue');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('parsing and validation', () => {
  it('reads the ticket list and details, dropping unknown fields', () => {
    const page = parseAdminPaymentPage({
      data: {
        payments: [
          {
            paymentId: 'PAY-1001',
            studentId: 'STU-101',
            studentName: 'Kavya Rao',
            amount: 1180,
            currency: 'INR',
            paymentStatus: 'FAILED',
            refundStatus: 'NOT_APPLICABLE',
            gatewayTransactionId: null,
            failureReason: 'Payment declined',
            paymentDate: '2026-10-29T10:30:00Z',
            retryAllowed: true,
            refundAllowed: false,
            gatewayResponse: { secret: 'x' },
          },
        ],
        pagination: { page: 1, limit: 10, total: 1 },
      },
    });
    expect(page.payments[0]).toEqual({ ...FAILED, examCycleId: null });
    expect(JSON.stringify(page)).not.toContain('secret');

    const details = parseAdminPaymentDetails({
      data: {
        paymentId: 'PAY-1001',
        studentId: 'STU-101',
        amount: 1180,
        currency: 'INR',
        paymentStatus: 'FAILED',
        gatewayTransactionId: null,
        failureReason: 'Payment declined',
        attemptHistory: [],
        refunds: [],
      },
    });
    expect(details.refundAllowed).toBe(false);
    expect(details.refundableBalance).toBeNull();
    expect(details.refundStatus).toBeNull();
  });

  it('rejects malformed revenue and keeps unknown statuses visible by name', () => {
    expect(() => parseRevenueReport({ data: { currency: 'INR' } })).toThrow(ApiError);
    const page = parseAdminPaymentPage({
      data: {
        payments: [{ ...FAILED, paymentStatus: 'DISPUTED', refundStatus: null }],
      },
    });
    expect(page.payments[0]?.paymentStatus).toEqual({ known: null, raw: 'DISPUTED' });
  });

  it('validates refund amounts against the backend balance', () => {
    const ok = { amount: '680', reason: 'Partial cancellation' };
    expect(validateRefund(ok, 680)).toEqual({});
    expect(validateRefund({ ...ok, amount: '680.01' }, 680).amount).toBeDefined();
    expect(validateRefund({ ...ok, amount: '0' }, 680).amount).toBeDefined();
    expect(validateRefund({ ...ok, amount: '10.123' }, 680).amount).toBeDefined();
    expect(validateRefund({ ...ok, reason: 'x' }, 680).reason).toBeDefined();
    expect(validateRefund({ ...ok, amount: '5000' }, null)).toEqual({});
  });
});
