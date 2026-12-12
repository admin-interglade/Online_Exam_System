import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { notificationsService } from '@/services/notifications/notifications-service';
import {
  parsePaymentHistory,
  paymentHistoryService,
  receiptFileName,
} from '@/services/payments/payment-history-service';
import { studentProfileService } from '@/services/student-profile/student-profile-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import { type PaymentHistoryItem, type PaymentHistoryPage } from '@/types/payments';
import { type StudentProfile } from '@/types/student-profile';
import * as download from '@/utils/download';

const STUDENT: SessionUser = {
  id: 'u1',
  displayName: 'Kavya Rao',
  roles: ['STUDENT'],
  permissions: ['student-dashboard:view', 'payments:read', 'payments:create'],
  dashboard: 'STUDENT',
};

const PAID: PaymentHistoryItem = {
  paymentId: 'PAY-1001',
  receiptNumber: 'REC-2026-0001',
  amount: 1180,
  currency: 'INR',
  status: 'SUCCESS',
  paymentDate: '2026-10-29T10:30:00Z',
  receiptAvailable: true,
};

const PREPARING: PaymentHistoryItem = {
  ...PAID,
  paymentId: 'PAY-1002',
  receiptNumber: null,
  receiptAvailable: false,
};
const PENDING: PaymentHistoryItem = {
  ...PREPARING,
  paymentId: 'PAY-1003',
  status: 'PENDING',
};
const FAILED: PaymentHistoryItem = { ...PREPARING, paymentId: 'PAY-1004', status: 'FAILED' };
const REFUNDED: PaymentHistoryItem = { ...PREPARING, paymentId: 'PAY-1005', status: 'REFUNDED' };

function history(payments: PaymentHistoryItem[], total = payments.length): PaymentHistoryPage {
  return { payments, pagination: { page: 1, limit: 10, total } };
}

const PROFILE = {
  contact: { email: 'kavya@example.org' },
} as unknown as StudentProfile;

async function renderHistory() {
  await act(() => router.navigate('/app/student/payments'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'Payment history', level: 1 });
}

describe('Payment history page', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(0);
    store.dispatch(sessionEstablished(STUDENT));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists payments with amount, date, reference, status and receipt availability', async () => {
    const fetch = vi
      .spyOn(paymentHistoryService, 'fetchHistory')
      .mockResolvedValue(history([PAID, PREPARING, PENDING, FAILED, REFUNDED]));
    await renderHistory();

    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(fetch).toHaveBeenCalledWith({ page: 1, limit: 10 }, expect.anything());
    expect(rows[0]).toHaveTextContent('₹1,180.00');
    expect(rows[0]).toHaveTextContent('PAY-1001');
    expect(rows[0]).toHaveTextContent('REC-2026-0001');
    expect(rows[0]).toHaveTextContent('Successful');
    expect(
      within(rows[0] as HTMLElement).getByRole('button', {
        name: 'Download receipt REC-2026-0001',
      }),
    ).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Receipt being prepared');
    expect(rows[2]).toHaveTextContent('Pending');
    expect(rows[2]).toHaveTextContent('Available once confirmed');
    expect(rows[3]).toHaveTextContent('Failed');
    expect(rows[4]).toHaveTextContent('Refunded');
    // Only the payment the backend marked as having a receipt offers a download.
    expect(within(table).getAllByRole('button', { name: /Download receipt/ })).toHaveLength(1);
  });

  it('shows the empty state', async () => {
    vi.spyOn(paymentHistoryService, 'fetchHistory').mockResolvedValue(history([]));
    await renderHistory();
    expect(await screen.findByText('No payments yet')).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    const fetch = vi
      .spyOn(paymentHistoryService, 'fetchHistory')
      .mockRejectedValueOnce(new ApiError('validation', { status: 400 }))
      .mockResolvedValue(history([PAID]));
    const user = userEvent.setup();
    await renderHistory();

    expect(await screen.findByText('Your payments could not be loaded.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('REC-2026-0001')).toBeInTheDocument();
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('requests the next page', async () => {
    const fetch = vi
      .spyOn(paymentHistoryService, 'fetchHistory')
      .mockResolvedValue(history([PAID], 25));
    const user = userEvent.setup();
    await renderHistory();

    await screen.findByText('REC-2026-0001');
    await user.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith({ page: 2, limit: 10 }, expect.anything());
    });
  });

  it('downloads the PDF receipt once per click', async () => {
    vi.spyOn(paymentHistoryService, 'fetchHistory').mockResolvedValue(history([PAID]));
    const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    let finish: () => void = () => undefined;
    const get = vi.spyOn(paymentHistoryService, 'downloadReceipt').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ blob, fileName: 'receipt-REC-2026-0001.pdf' });
          };
        }),
    );
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => undefined);
    const user = userEvent.setup();
    await renderHistory();

    const button = await screen.findByRole('button', { name: 'Download receipt REC-2026-0001' });
    await user.click(button);
    await user.click(button);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'PAY-1001' }));
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(blob, 'receipt-REC-2026-0001.pdf');
    });
  });

  it('explains a receipt that is not ready yet (409)', async () => {
    vi.spyOn(paymentHistoryService, 'fetchHistory').mockResolvedValue(history([PAID]));
    vi.spyOn(paymentHistoryService, 'downloadReceipt').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const user = userEvent.setup();
    await renderHistory();

    await user.click(await screen.findByRole('button', { name: 'Download receipt REC-2026-0001' }));
    expect(await screen.findByText(/still being prepared/)).toBeInTheDocument();
  });

  it('emails the receipt to the profile address, or another one the student enters', async () => {
    vi.spyOn(paymentHistoryService, 'fetchHistory').mockResolvedValue(history([PAID]));
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    const resend = vi.spyOn(paymentHistoryService, 'resendReceipt').mockResolvedValue();
    const user = userEvent.setup();
    await renderHistory();

    await user.click(await screen.findByRole('button', { name: 'Email receipt REC-2026-0001' }));
    const dialog = await screen.findByRole('dialog', { name: 'Email receipt' });
    const field = within(dialog).getByLabelText(/Email address/);
    await waitFor(() => {
      expect(field).toHaveValue('kavya@example.org');
    });

    await user.clear(field);
    await user.type(field, 'not-an-email');
    await user.click(within(dialog).getByRole('button', { name: 'Send receipt' }));
    expect(within(dialog).getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(resend).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, 'parent@example.org');
    await user.click(within(dialog).getByRole('button', { name: 'Send receipt' }));
    await waitFor(() => {
      expect(resend).toHaveBeenCalledWith('PAY-1001', 'parent@example.org');
    });
    expect(await screen.findByText('Receipt email requested')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains a rate-limited resend', async () => {
    vi.spyOn(paymentHistoryService, 'fetchHistory').mockResolvedValue(history([PAID]));
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    vi.spyOn(paymentHistoryService, 'resendReceipt').mockRejectedValue(
      new ApiError('rateLimited', { status: 429, retryAfterSeconds: 120 }),
    );
    const user = userEvent.setup();
    await renderHistory();

    await user.click(await screen.findByRole('button', { name: 'Email receipt REC-2026-0001' }));
    const dialog = await screen.findByRole('dialog', { name: 'Email receipt' });
    await waitFor(() => {
      expect(within(dialog).getByLabelText(/Email address/)).toHaveValue('kavya@example.org');
    });
    await user.click(within(dialog).getByRole('button', { name: 'Send receipt' }));
    expect(await within(dialog).findByText(/Try again in 2 minute/)).toBeInTheDocument();
  });

  it('is not available to other roles', async () => {
    store.dispatch(sessionCleared());
    store.dispatch(
      sessionEstablished({
        id: 'org-1',
        displayName: 'Org Admin',
        roles: ['ORGANIZATION_ADMIN'],
        permissions: ['payments:read'],
        dashboard: 'ORGANIZATION_ADMIN',
      }),
    );
    const fetch = vi.spyOn(paymentHistoryService, 'fetchHistory');
    await act(() => router.navigate('/app/student/payments'));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('payment history parsing', () => {
  it('reads the ticket response and keeps only whitelisted fields', () => {
    const page = parsePaymentHistory(
      {
        success: true,
        data: {
          payments: [
            {
              paymentId: 'PAY-1001',
              receiptNumber: 'REC-2026-0001',
              amount: 1180,
              currency: 'INR',
              status: 'SUCCESS',
              paymentDate: '2026-10-29T10:30:00Z',
              receiptAvailable: true,
              cardNumber: '4111111111111111',
            },
          ],
          pagination: { page: 1, limit: 10, total: 1 },
        },
      },
      { page: 1, limit: 10 },
    );
    expect(page).toEqual(history([PAID]));
    expect(JSON.stringify(page)).not.toContain('4111');
  });

  it('never offers a receipt for an unverified payment, and rejects bad rows', () => {
    const page = parsePaymentHistory(
      {
        data: {
          payments: [
            {
              paymentId: 'P1',
              amount: 1,
              currency: 'INR',
              status: 'PENDING',
              receiptAvailable: true,
            },
            { paymentId: 'P2', amount: 1, currency: 'INR', status: 'WEIRD' },
          ],
        },
      },
      { page: 3, limit: 10 },
    );
    expect(page.payments[0]?.receiptAvailable).toBe(false);
    expect(page.payments[1]?.status).toBe('UNKNOWN');
    expect(page.pagination).toEqual({ page: 3, limit: 10, total: 2 });
    expect(() =>
      parsePaymentHistory({ data: { payments: [{ paymentId: 'P3' }] } }, { page: 1, limit: 10 }),
    ).toThrow(ApiError);
  });

  it('builds a safe receipt file name', () => {
    expect(receiptFileName({ paymentId: 'PAY-1', receiptNumber: 'REC/2026 01' })).toBe(
      'receipt-REC-2026-01.pdf',
    );
    expect(receiptFileName({ paymentId: 'PAY-1', receiptNumber: null })).toBe('receipt-PAY-1.pdf');
  });
});
