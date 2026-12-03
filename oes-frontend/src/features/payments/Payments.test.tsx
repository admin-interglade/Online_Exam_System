import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { notificationsService } from '@/services/notifications/notifications-service';
import { paymentService } from '@/services/payments/payment-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type PaymentOrder, type RegistrationPayment } from '@/types/payments';

import { GATEWAYS } from './gateways';
import { razorpayGateway } from './gateways/razorpay-gateway';
import { browserNavigation, redirectGateway } from './gateways/redirect-gateway';
import { payAction, receiptLink } from './payment-model';

const FEE = { amountMinor: 49_900, currency: 'INR' };

const DUE: RegistrationPayment = {
  status: 'DUE',
  fee: FEE,
  canPay: true,
  retryAllowed: false,
  sponsorName: null,
  latestTransaction: null,
};

const PAID: RegistrationPayment = {
  ...DUE,
  status: 'PAID',
  canPay: false,
  latestTransaction: {
    reference: 'OES-PAY-0001',
    gatewayReference: 'pay_ABC123',
    amount: FEE,
    paidAt: '2026-12-03T10:00:00Z',
    status: 'SUCCEEDED',
    receiptUrl: 'https://receipts.example.org/OES-PAY-0001',
  },
};

const ORDER: PaymentOrder = {
  orderId: 'order-1',
  amount: FEE,
  checkout: { provider: 'razorpay', keyId: 'rzp_test_public', providerOrderId: 'order_RZP1' },
};

function signIn(permissions = ['student-dashboard:view', 'payments:read', 'payments:create']) {
  store.dispatch(
    sessionEstablished({
      id: 'u1',
      displayName: 'Kavya Rao',
      roles: ['STUDENT'],
      permissions,
      dashboard: 'STUDENT',
    }),
  );
}

async function renderPayment() {
  await act(() => router.navigate('/app/student/payment'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'Registration fee', level: 1 });
}

const feeCard = () => screen.findByRole('region', { name: 'Registration fee' });

describe('Registration fee payment', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.spyOn(paymentService, 'isConfigured').mockReturnValue(true);
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(0);
    signIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('says online payment is unavailable while the payment API is not configured', async () => {
    vi.spyOn(paymentService, 'isConfigured').mockReturnValue(false);
    await renderPayment();
    expect(await screen.findByText('Online payment is not available yet')).toBeInTheDocument();
  });

  it('shows the fee from the backend and is marked paid only after backend confirmation', async () => {
    const fetch = vi
      .spyOn(paymentService, 'fetchRegistrationPayment')
      .mockResolvedValueOnce(DUE)
      .mockResolvedValue(PAID);
    const create = vi.spyOn(paymentService, 'createRegistrationOrder').mockResolvedValue(ORDER);
    const open = vi
      .spyOn(GATEWAYS.razorpay, 'open')
      .mockResolvedValue({ kind: 'completed', result: { razorpay_payment_id: 'pay_ABC123' } });
    const verify = vi.spyOn(paymentService, 'verifyRegistrationOrder').mockResolvedValue(PAID);
    const user = userEvent.setup();
    await renderPayment();

    const card = await feeCard();
    expect(within(card).getByText('₹499.00')).toBeInTheDocument();
    expect(within(card).getByText('Payment due')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Pay Now' }));

    expect(create).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(open.mock.calls[0]?.[0]).toEqual(ORDER);
    await waitFor(() => {
      expect(verify).toHaveBeenCalledWith('order-1', { razorpay_payment_id: 'pay_ABC123' });
    });
    expect(await within(card).findByText('Paid')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    const details = await screen.findByRole('region', { name: 'Transaction details' });
    expect(within(details).getByText('OES-PAY-0001')).toBeInTheDocument();
    expect(within(details).getByRole('link', { name: /View receipt/ })).toHaveAttribute(
      'href',
      'https://receipts.example.org/OES-PAY-0001',
    );
  });

  it('never shows paid when the gateway reports success but the backend cannot confirm', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationPayment').mockResolvedValue(DUE);
    vi.spyOn(paymentService, 'createRegistrationOrder').mockResolvedValue(ORDER);
    vi.spyOn(GATEWAYS.razorpay, 'open').mockResolvedValue({ kind: 'completed', result: {} });
    vi.spyOn(paymentService, 'verifyRegistrationOrder').mockRejectedValue(new ApiError('network'));
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();
    await user.click(within(card).getByRole('button', { name: 'Pay Now' }));
    expect(
      await within(card).findByText('We could not confirm your payment yet'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Payment due')).toBeInTheDocument();
    expect(within(card).queryByText('Paid')).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Check payment status' })).toBeInTheDocument();
  });

  it('treats closing the checkout as cancelled and a decline as failed, never as paid', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationPayment').mockResolvedValue(DUE);
    vi.spyOn(paymentService, 'createRegistrationOrder').mockResolvedValue(ORDER);
    const open = vi.spyOn(GATEWAYS.razorpay, 'open').mockResolvedValueOnce({ kind: 'dismissed' });
    const verify = vi.spyOn(paymentService, 'verifyRegistrationOrder');
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();

    await user.click(within(card).getByRole('button', { name: 'Pay Now' }));
    expect(await within(card).findByText('Payment cancelled')).toBeInTheDocument();

    open.mockResolvedValueOnce({ kind: 'failed' });
    await user.click(await within(card).findByRole('button', { name: 'Pay Now' }));
    expect(await within(card).findByText('Payment not completed')).toBeInTheDocument();
    expect(verify).not.toHaveBeenCalled();
    expect(within(card).getByText('Payment due')).toBeInTheDocument();
  });

  it('starts only one payment for repeated clicks', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationPayment').mockResolvedValue(DUE);
    let finishOrder: (order: PaymentOrder) => void = () => undefined;
    const create = vi.spyOn(paymentService, 'createRegistrationOrder').mockImplementation(
      () =>
        new Promise((resolve) => {
          finishOrder = resolve;
        }),
    );
    vi.spyOn(GATEWAYS.razorpay, 'open').mockResolvedValue({ kind: 'dismissed' });
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();
    const pay = within(card).getByRole('button', { name: 'Pay Now' });
    await user.click(pay);
    await user.click(pay);
    expect(within(card).getByRole('button', { name: /Preparing payment/ })).toBeDisabled();
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishOrder(ORDER);
      await Promise.resolve();
    });
  });

  it('explains when the order cannot be created, without charging', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationPayment').mockResolvedValue(DUE);
    vi.spyOn(paymentService, 'createRegistrationOrder').mockRejectedValue(
      new ApiError('server', { status: 500 }),
    );
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();
    await user.click(within(card).getByRole('button', { name: 'Pay Now' }));
    expect(await within(card).findByText('Payment could not start')).toBeInTheDocument();
    expect(within(card).getByText(/You were not charged/)).toBeInTheDocument();
  });

  it('never offers Pay Now to sponsored or exempt students', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationPayment').mockResolvedValue({
      ...DUE,
      status: 'SPONSORED',
      fee: null,
      canPay: false,
      sponsorName: 'Demo Public School',
    });
    await renderPayment();
    const card = await feeCard();
    expect(within(card).getByText('Sponsored')).toBeInTheDocument();
    expect(within(card).getByText(/paid by Demo Public School/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Pay Now' })).not.toBeInTheDocument();
  });

  it('offers a check for pending payments and a retry only when allowed', async () => {
    const fetch = vi
      .spyOn(paymentService, 'fetchRegistrationPayment')
      .mockResolvedValueOnce({ ...DUE, status: 'PENDING', canPay: false })
      .mockResolvedValue({ ...DUE, status: 'FAILED', retryAllowed: true });
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();
    expect(within(card).getByText('Confirming')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Pay Now' })).not.toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Check payment status' }));
    expect(
      await within(card).findByRole('button', { name: 'Try payment again' }),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('hides Pay Now without the payments:create permission', async () => {
    store.dispatch(sessionCleared());
    signIn(['student-dashboard:view', 'payments:read']);
    vi.spyOn(paymentService, 'fetchRegistrationPayment').mockResolvedValue(DUE);
    await renderPayment();
    const card = await feeCard();
    expect(within(card).getByText('Payment due')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Pay Now' })).not.toBeInTheDocument();
  });

  it('shows an error with a working retry when the status cannot load', async () => {
    queryClient.setDefaultOptions({ queries: { retry: false } });
    vi.spyOn(paymentService, 'fetchRegistrationPayment')
      // A client error is not retried automatically (server errors are, with back-off).
      .mockRejectedValueOnce(new ApiError('notFound', { status: 404 }))
      .mockResolvedValue(DUE);
    const user = userEvent.setup();
    await renderPayment();
    expect(await screen.findByText("We couldn't load your payment status")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Payment due')).toBeInTheDocument();
    queryClient.setDefaultOptions({ queries: { retry: undefined } });
  });
});

describe('gateway adapters', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.Razorpay;
  });

  function fakeRazorpay(script: (options: Record<string, unknown>, failed: () => void) => void) {
    window.Razorpay = class {
      private failedListener: () => void = () => undefined;
      constructor(private readonly options: Record<string, unknown>) {}
      on(_event: string, listener: () => void) {
        this.failedListener = listener;
      }
      open() {
        script(this.options, this.failedListener);
      }
    } as unknown as NonNullable<Window['Razorpay']>;
  }

  it('passes only the backend order and public key to Razorpay, and forwards its result', async () => {
    let seen: Record<string, unknown> = {};
    fakeRazorpay((options) => {
      seen = options;
      (options.handler as (r: Record<string, string>) => void)({
        razorpay_payment_id: 'pay_1',
        razorpay_order_id: 'order_RZP1',
        razorpay_signature: 'sig',
      });
    });
    const outcome = await razorpayGateway.open(ORDER, { appName: 'OES' });
    expect(seen).toMatchObject({
      key: 'rzp_test_public',
      order_id: 'order_RZP1',
      amount: 49_900,
      currency: 'INR',
    });
    expect(outcome).toEqual({
      kind: 'completed',
      result: {
        razorpay_payment_id: 'pay_1',
        razorpay_order_id: 'order_RZP1',
        razorpay_signature: 'sig',
      },
    });
  });

  it('reports a decline followed by closing as failed, and a plain close as dismissed', async () => {
    fakeRazorpay((options, failed) => {
      failed();
      (options.modal as { ondismiss: () => void }).ondismiss();
    });
    expect(await razorpayGateway.open(ORDER, { appName: 'OES' })).toEqual({ kind: 'failed' });
    fakeRazorpay((options) => {
      (options.modal as { ondismiss: () => void }).ondismiss();
    });
    expect(await razorpayGateway.open(ORDER, { appName: 'OES' })).toEqual({ kind: 'dismissed' });
  });

  it('follows only https hosted-checkout addresses', async () => {
    const assign = vi.spyOn(browserNavigation, 'assign').mockImplementation(() => undefined);
    const redirect = (url: string): PaymentOrder => ({
      ...ORDER,
      checkout: { provider: 'redirect', url },
    });
    await expect(
      redirectGateway.open(redirect('https://pay.example/checkout/1'), { appName: 'OES' }),
    ).resolves.toEqual({ kind: 'redirected' });
    expect(assign).toHaveBeenCalledWith('https://pay.example/checkout/1');
    await expect(
      redirectGateway.open(redirect('http://pay.example/x'), { appName: 'OES' }),
    ).rejects.toThrow();
    await expect(
      redirectGateway.open(redirect('javascript:alert(1)'), { appName: 'OES' }),
    ).rejects.toThrow();
    expect(assign).toHaveBeenCalledTimes(1);
  });
});

describe('payment model', () => {
  it('offers payment only when the backend allows it', () => {
    expect(payAction(DUE)).toBe('pay');
    expect(payAction({ ...DUE, canPay: false })).toBeNull();
    expect(payAction({ ...DUE, status: 'FAILED', retryAllowed: true })).toBe('retry');
    expect(payAction({ ...DUE, status: 'FAILED', retryAllowed: false })).toBeNull();
    expect(payAction({ ...DUE, status: 'PAID' })).toBeNull();
    expect(payAction({ ...DUE, status: 'EXEMPT' })).toBeNull();
  });

  it('opens only safe receipt links', () => {
    expect(receiptLink('/app/student/receipts/1')).toEqual({
      href: '/app/student/receipts/1',
      external: false,
    });
    expect(receiptLink('javascript:alert(1)')).toBeNull();
    expect(receiptLink('http://insecure.example')).toBeNull();
    expect(receiptLink('//evil.example')).toBeNull();
  });
});
