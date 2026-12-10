import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { authService } from '@/services/auth/auth-service';
import { notificationsService } from '@/services/notifications/notifications-service';
import { paymentAttemptStore } from '@/services/payments/payment-attempt';
import {
  parsePaymentOrder,
  parsePaymentStatus,
  parseRegistrationFee,
  paymentService,
} from '@/services/payments/payment-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import { type PaymentOrder, type RegistrationFee } from '@/types/payments';

import { paymentGateway } from './gateways';
import { razorpayGateway } from './gateways/razorpay-gateway';
import { formatAmount, paymentView, toMinorUnits } from './payment-model';

const FEE: RegistrationFee = {
  baseAmount: 1000,
  taxAmount: 180,
  discountAmount: 0,
  totalAmount: 1180,
  currency: 'INR',
  paymentStatus: 'PENDING',
  paymentId: null,
  examCycleId: null,
  openOrder: null
};

const PAID_FEE: RegistrationFee = { ...FEE, paymentStatus: 'SUCCESS' };

const ORDER: PaymentOrder = {
  paymentId: 'PAY-1001',
  orderId: 'ORDER-1001',
  amount: 1180,
  currency: 'INR',
  gatewayKey: 'rzp_test_public',
  checkoutRequired: true,
};

const COMPLETED = {
  kind: 'completed' as const,
  result: {
    gatewayOrderId: 'ORDER-1001',
    gatewayPaymentId: 'GATEWAY-PAY-1001',
    signature: 'sig-abc',
  },
};

const SESSION_USER: SessionUser = {
  id: 'u1',
  displayName: 'Kavya Rao',
  roles: ['STUDENT'],
  permissions: ['student-dashboard:view', 'payments:read', 'payments:create'],
  dashboard: 'STUDENT' as const,
};

function signIn(permissions: SessionUser['permissions'] = SESSION_USER.permissions) {
  store.dispatch(sessionEstablished({ ...SESSION_USER, permissions }));
}

async function renderPayment() {
  await act(() => router.navigate('/app/student/payment'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { level: 1 });
}

const feeCard = () => screen.findByRole('region', { name: 'Registration fee' });

function line(card: HTMLElement, label: string): string {
  const term = within(card).getByText(
    (_content, element) => element?.textContent.replace(/\s+/g, ' ').trim() === label,
    { selector: 'dt' },
  );
  return term.nextElementSibling?.textContent ?? '';
}

describe('Registration fee payment page', () => {
  let fetchSession: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    queryClient.clear();
    sessionStorage.clear();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(0);
    fetchSession = vi.spyOn(authService, 'fetchSession').mockResolvedValue(SESSION_USER);
    signIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the backend fee breakdown, status and Pay Securely', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    await renderPayment();

    const card = await feeCard();
    expect(line(card, 'Registration fee')).toBe('₹1,000.00');
    expect(line(card, 'Taxes')).toBe('₹180.00');
    expect(line(card, 'Discount')).toBe('None');
    expect(line(card, 'Total amount')).toBe('₹1,180.00');
    expect(card).toHaveTextContent('Currency: INR');
    expect(within(card).getByRole('button', { name: /^Pay Securely/ })).toHaveTextContent(
      'Pay Securely ₹1,180.00',
    );
    expect(within(card).getByText('Payment pending')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /^Pay Securely/ })).toBeEnabled();
  });

  it('shows a loading state, then an error with retry when the fee cannot be loaded', async () => {
    const fetch = vi
      .spyOn(paymentService, 'fetchRegistrationFee')
      .mockRejectedValueOnce(new ApiError('forbidden', { status: 403 }))
      .mockResolvedValue(FEE);
    const user = userEvent.setup();
    await renderPayment();

    expect(await screen.findByText("We couldn't load your registration fee")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('button', { name: /^Pay Securely/ })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('applies a coupon with backend amounts, sends it with the order, and can remove it', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    const validate = vi.spyOn(paymentService, 'validateCoupon').mockResolvedValue({
      couponCode: 'WELCOME10',
      discountAmount: 100,
      totalAmount: 1080,
      currency: 'INR',
    });
    const create = vi
      .spyOn(paymentService, 'createOrder')
      .mockResolvedValue({ ...ORDER, amount: 1080 });
    vi.spyOn(paymentGateway, 'open').mockResolvedValue({ kind: 'dismissed' });
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();

    await user.type(within(card).getByLabelText('Coupon code'), '  WELCOME10 ');
    await user.click(within(card).getByRole('button', { name: 'Apply Coupon' }));

    expect(await within(card).findByText('Coupon applied')).toBeInTheDocument();
    expect(validate).toHaveBeenCalledWith('WELCOME10', null);
    expect(within(card).getByLabelText('Use a different coupon code')).toHaveValue('');
    expect(line(card, 'Discount (WELCOME10)')).toBe('− ₹100.00');
    expect(line(card, 'Total amount')).toBe('₹1,080.00');

    await user.click(within(card).getByRole('button', { name: /^Pay Securely/ }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        couponCode: 'WELCOME10',
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        examCycleId: null,
        retryPaymentId: null,
      });
    });
    expect(await within(card).findByText('Payment cancelled')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Remove coupon' }));
    expect(line(card, 'Total amount')).toBe('₹1,180.00');
    expect(line(card, 'Discount')).toBe('None');
  });

  it('explains a rejected coupon and keeps the backend total', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    vi.spyOn(paymentService, 'validateCoupon').mockRejectedValue(
      new ApiError('validation', { status: 422, code: 'COUPON_EXPIRED' }),
    );
    const user = userEvent.setup();
    await renderPayment();
    const card = await feeCard();

    await user.click(within(card).getByRole('button', { name: 'Apply Coupon' }));
    expect(within(card).getByText('Enter a coupon code.')).toBeInTheDocument();

    await user.type(within(card).getByLabelText('Coupon code'), 'OLD50');
    await user.click(within(card).getByRole('button', { name: 'Apply Coupon' }));
    expect(await within(card).findByText('This coupon has expired.')).toBeInTheDocument();
    expect(line(card, 'Total amount')).toBe('₹1,180.00');
  });

  it('pays, verifies with the backend, and only then shows success and activation', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee')
      .mockResolvedValueOnce(FEE)
      .mockResolvedValue({ ...PAID_FEE, paymentId: 'PAY-1001' });
    const create = vi.spyOn(paymentService, 'createOrder').mockResolvedValue(ORDER);
    const open = vi.spyOn(paymentGateway, 'open').mockResolvedValue(COMPLETED);
    const verify = vi.spyOn(paymentService, 'verifyPayment').mockResolvedValue({
      paymentStatus: 'SUCCESS',
      accountStatus: 'ACTIVE',
      examAccess: true,
    });
    vi.spyOn(paymentService, 'fetchPaymentStatus').mockResolvedValue({
      paymentId: 'PAY-1001',
      paymentStatus: 'SUCCESS',
      accountStatus: 'ACTIVE',
      examAccess: true,
      amount: 1180,
      currency: 'INR',
      gatewayPaymentId: 'GATEWAY-PAY-1001',
      paidAt: '2026-12-04T10:00:00Z',
      retryAllowed: null,
      message: null,
    });
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    expect(create).toHaveBeenCalledWith({
      couponCode: null,
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      examCycleId: null,
      retryPaymentId: null,
    });
    expect(open.mock.calls[0]?.[0]).toEqual(ORDER);
    await waitFor(() => {
      expect(verify).toHaveBeenCalledWith({ paymentId: 'PAY-1001', ...COMPLETED.result });
    });

    const confirmation = await screen.findByRole('region', { name: 'Payment confirmation' });
    expect(within(confirmation).getByText('Payment Successful!')).toBeInTheDocument();
    expect(await within(confirmation).findByText('GATEWAY-PAY-1001')).toBeInTheDocument();
    expect(within(confirmation).getByText('PAY-1001')).toBeInTheDocument();
    expect(within(confirmation).getByText('Active')).toBeInTheDocument();
    expect(within(confirmation).getByText('Unlocked')).toBeInTheDocument();
    expect(within(confirmation).getByText('Confirmed')).toBeInTheDocument();
    await user.click(
      within(confirmation).getByRole('button', { name: /Continue to Registration Confirmation/ }),
    );
    const registered = await screen.findByRole('region', { name: 'Registration confirmation' });
    expect(within(registered).getByRole('heading', { name: "You're Registered!" })).toHaveFocus();
    expect(within(registered).getByText('Kavya Rao')).toBeInTheDocument();
    expect(within(registered).getByRole('link', { name: /Go to Student Home/ })).toHaveAttribute(
      'href',
      '/app/dashboard',
    );
    expect(screen.queryByRole('button', { name: /^Pay Securely/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Coupon code')).not.toBeInTheDocument();
    // The session is re-read so permissions granted on activation apply.
    await waitFor(() => {
      expect(fetchSession).toHaveBeenCalled();
    });
  });

  it('starts only one order when Pay Securely is clicked repeatedly', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    let resolveOrder: (order: PaymentOrder) => void = () => undefined;
    const create = vi.spyOn(paymentService, 'createOrder').mockImplementation(
      () =>
        new Promise<PaymentOrder>((resolve) => {
          resolveOrder = resolve;
        }),
    );
    vi.spyOn(paymentGateway, 'open').mockResolvedValue({ kind: 'dismissed' });
    const user = userEvent.setup();
    await renderPayment();

    const pay = await screen.findByRole('button', { name: /^Pay Securely/ });
    await user.click(pay);
    await user.click(pay);
    await user.dblClick(pay);
    expect(create).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Preparing payment…')).toBeInTheDocument();
    await act(async () => {
      resolveOrder(ORDER);
      await Promise.resolve();
    });
    expect(await screen.findByText('Payment cancelled')).toBeInTheDocument();
  });

  it('after a cancelled checkout, paying again reuses the same order request (no double charge)', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    const create = vi.spyOn(paymentService, 'createOrder').mockResolvedValue(ORDER);
    vi.spyOn(paymentGateway, 'open').mockResolvedValue({ kind: 'dismissed' });
    const verify = vi.spyOn(paymentService, 'verifyPayment');
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    expect(await screen.findByText('Payment cancelled')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Pay Securely/ }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(2);
    });
    const [first, second] = create.mock.calls.map((call) => call[0].idempotencyKey);
    expect(second).toBe(first);
    expect(verify).not.toHaveBeenCalled();
  });

  it('shows a failure with Retry Payment, which starts a new order', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    const create = vi.spyOn(paymentService, 'createOrder').mockResolvedValue(ORDER);
    vi.spyOn(paymentGateway, 'open').mockResolvedValue(COMPLETED);
    vi.spyOn(paymentService, 'verifyPayment').mockResolvedValue({
      paymentStatus: 'FAILED',
      accountStatus: 'PENDING_PAYMENT',
      examAccess: false,
    });
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    const card = await feeCard();
    const retry = await within(card).findByRole('button', { name: 'Retry Payment' });
    expect(within(card).getByRole('alert')).toHaveTextContent('Payment failed');
    expect(screen.queryByRole('region', { name: 'Payment confirmation' })).not.toBeInTheDocument();

    await user.click(retry);
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(2);
    });
    const [first, second] = create.mock.calls.map((call) => call[0].idempotencyKey);
    expect(second).not.toBe(first);
  });

  it('treats an unconfirmed verification as pending, never as failed or paid', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    vi.spyOn(paymentService, 'createOrder').mockResolvedValue(ORDER);
    vi.spyOn(paymentGateway, 'open').mockResolvedValue(COMPLETED);
    vi.spyOn(paymentService, 'verifyPayment').mockRejectedValue(new ApiError('network'));
    vi.spyOn(paymentService, 'fetchPaymentStatus').mockResolvedValue({
      paymentId: 'PAY-1001',
      paymentStatus: 'PENDING',
      accountStatus: null,
      examAccess: null,
      amount: null,
      currency: null,
      gatewayPaymentId: null,
      paidAt: null,
      retryAllowed: null,
      message: null,
    });
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    const card = await feeCard();
    expect(
      await within(card).findByText('We could not confirm your payment yet'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Confirming')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Check payment status' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /^Pay Securely|Retry Payment/ })).toBeNull();
    expect(screen.queryByText('Payment Successful!')).not.toBeInTheDocument();
  });

  it('after a refresh, shows the stored payment as confirming and creates no new order', async () => {
    paymentAttemptStore.write({
      userId: 'u1',
      idempotencyKey: 'key-1',
      couponCode: null,
      paymentId: 'PAY-1001',
      submitted: true,
    });
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    const create = vi.spyOn(paymentService, 'createOrder');
    const status = vi
      .spyOn(paymentService, 'fetchPaymentStatus')
      .mockResolvedValueOnce({
        paymentId: 'PAY-1001',
        paymentStatus: 'PENDING',
        accountStatus: null,
        examAccess: null,
        amount: null,
        currency: null,
        gatewayPaymentId: null,
        paidAt: null,
        retryAllowed: null,
        message: null,
      })
      .mockResolvedValue({
        paymentId: 'PAY-1001',
        paymentStatus: 'SUCCESS',
        accountStatus: 'ACTIVE',
        examAccess: true,
        amount: 1180,
        currency: 'INR',
        gatewayPaymentId: 'GATEWAY-PAY-1001',
        paidAt: '2026-12-04T10:00:00Z',
        retryAllowed: null,
        message: null,
      });
    const user = userEvent.setup();
    await renderPayment();

    const card = await feeCard();
    expect(await within(card).findByText('Payment confirmation in progress')).toBeInTheDocument();
    expect(status).toHaveBeenCalledWith('PAY-1001', expect.anything());
    expect(within(card).queryByRole('button', { name: /^Pay Securely/ })).toBeNull();

    await user.click(within(card).getByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByText('Payment Successful!')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(paymentAttemptStore.read('u1')?.submitted).toBe(false);
    });
  });

  it('never offers payment for an already-paid registration', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(PAID_FEE);
    await renderPayment();
    expect(await screen.findByText('Payment Successful!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay Securely|Retry Payment/ })).toBeNull();
    expect(screen.queryByLabelText('Coupon code')).not.toBeInTheDocument();
    // Account status and exam access are not claimed without the backend saying so.
    expect(screen.queryByText('Unlocked')).not.toBeInTheDocument();
  });

  it('reports an order the backend rejects as existing, without opening checkout', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    vi.spyOn(paymentService, 'createOrder').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const open = vi.spyOn(paymentGateway, 'open');
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    expect(await screen.findByText('Payment already in progress or complete')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });

  it('shows an order failure without opening checkout', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    vi.spyOn(paymentService, 'createOrder').mockRejectedValue(
      new ApiError('server', { status: 500 }),
    );
    const open = vi.spyOn(paymentGateway, 'open');
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    expect(await screen.findByText('Payment could not start')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Pay Securely/ })).toBeEnabled();
  });

  it('hides the pay button without the payments:create permission', async () => {
    store.dispatch(sessionCleared());
    signIn(['student-dashboard:view', 'payments:read']);
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    await renderPayment();
    const card = await feeCard();
    expect(within(card).getByText('Payment pending')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /^Pay Securely/ })).toBeNull();
  });
});

describe('payment parsing and model', () => {
  it('parses the fee, accepting decimal strings and dropping unknown fields', () => {
    const fee = parseRegistrationFee({
      success: true,
      data: {
        baseAmount: '1000.00',
        taxAmount: 180,
        totalAmount: 1180,
        currency: 'inr',
        paymentStatus: 'PENDING',
        cardNumber: '4111111111111111',
      },
    });
    expect(fee).toEqual({ ...FEE, discountAmount: null });
    expect(fee).not.toHaveProperty('cardNumber');
  });

  it('reads a refunded fee', () => {
    expect(
      parseRegistrationFee({
        data: { baseAmount: 1, totalAmount: 1, currency: 'INR', paymentStatus: 'REFUNDED' },
      }).paymentStatus,
    ).toBe('REFUNDED');
  });

  it('marks an unrecognized status UNKNOWN and rejects a fee without a total', () => {
    expect(
      parseRegistrationFee({
        data: { baseAmount: 1, totalAmount: 1, currency: 'INR', paymentStatus: 'WEIRD' },
      }).paymentStatus,
    ).toBe('UNKNOWN');
    expect(() =>
      parseRegistrationFee({ data: { baseAmount: 1, currency: 'INR', paymentStatus: 'PENDING' } }),
    ).toThrow(ApiError);
    expect(() =>
      parseRegistrationFee({
        data: { baseAmount: -5, totalAmount: 1, currency: 'INR', paymentStatus: 'PENDING' },
      }),
    ).toThrow(ApiError);
  });

  it('parses an order and a status response', () => {
    expect(parsePaymentOrder({ success: true, data: { ...ORDER, secret: 'x' } })).toEqual(ORDER);
    expect(() => parsePaymentOrder({ data: { ...ORDER, orderId: '' } })).toThrow(ApiError);
    expect(
      parsePaymentStatus({ data: { paymentStatus: 'PENDING', paidAt: 'not a date' } }, 'PAY-1'),
    ).toMatchObject({ paymentId: 'PAY-1', paymentStatus: 'PENDING', paidAt: null });
  });

  it('derives the view from backend answers only', () => {
    const base = { fee: FEE, attempt: null, status: undefined, verification: null };
    const submitted = {
      userId: 'u1',
      idempotencyKey: 'k',
      couponCode: null,
      paymentId: 'PAY-1',
      submitted: true,
    };
    expect(paymentView(base)).toBe('due');
    expect(paymentView({ ...base, fee: PAID_FEE })).toBe('paid');
    expect(paymentView({ ...base, fee: { ...FEE, paymentStatus: 'FAILED' } })).toBe('failed');
    expect(paymentView({ ...base, fee: { ...FEE, paymentStatus: 'UNKNOWN' } })).toBe('unknown');
    expect(paymentView({ ...base, fee: { ...FEE, paymentStatus: 'REFUNDED' } })).toBe('refunded');
    expect(paymentView({ ...base, attempt: submitted })).toBe('confirming');
    expect(
      paymentView({
        ...base,
        attempt: submitted,
        verification: { paymentStatus: 'FAILED', accountStatus: null, examAccess: null },
      }),
    ).toBe('failed');
  });

  it('formats backend amounts without recalculating them', () => {
    expect(formatAmount(1180, 'INR', 'en-IN')).toBe('₹1,180.00');
    expect(toMinorUnits(1080, 'INR')).toBe(108_000);
    expect(toMinorUnits(1080.5, 'INR')).toBe(108_050);
    expect(toMinorUnits(500, 'JPY')).toBe(500);
  });

  it('reuses an unfinished attempt for the same coupon and starts a new one otherwise', () => {
    sessionStorage.clear();
    const first = paymentAttemptStore.begin('u1', null);
    expect(paymentAttemptStore.begin('u1', null).idempotencyKey).toBe(first.idempotencyKey);
    expect(paymentAttemptStore.begin('u1', 'SAVE5').idempotencyKey).not.toBe(first.idempotencyKey);
    expect(paymentAttemptStore.read('someone-else')).toBeNull();
  });
});

describe('Razorpay adapter', () => {
  afterEach(() => {
    delete window.Razorpay;
  });

  it('opens checkout with the backend order and forwards the result for verification', async () => {
    let options: Record<string, unknown> = {};
    window.Razorpay = class {
      constructor(opts: Record<string, unknown>) {
        options = opts;
      }
      on() {
        return undefined;
      }
      open() {
        (options.handler as (r: Record<string, string>) => void)({
          razorpay_payment_id: 'pay_1',
          razorpay_order_id: 'ORDER-1001',
          razorpay_signature: 'sig',
        });
      }
    } as unknown as NonNullable<typeof window.Razorpay>;

    const outcome = await razorpayGateway.open(ORDER, { appName: 'OES' });
    expect(options).toMatchObject({
      key: 'rzp_test_public',
      order_id: 'ORDER-1001',
      amount: 118_000,
      currency: 'INR',
    });
    expect(outcome).toEqual({
      kind: 'completed',
      result: { gatewayOrderId: 'ORDER-1001', gatewayPaymentId: 'pay_1', signature: 'sig' },
    });
  });

  it('reports a dismissed window after a decline as failed', async () => {
    window.Razorpay = class {
      private failed: () => void = () => undefined;
      constructor(private readonly opts: { modal: { ondismiss: () => void } }) {}
      on(_event: string, listener: () => void) {
        this.failed = listener;
      }
      open() {
        this.failed();
        this.opts.modal.ondismiss();
      }
    };

    await expect(razorpayGateway.open(ORDER, { appName: 'OES' })).resolves.toEqual({
      kind: 'failed',
    });
  });
});

describe('Failed and abandoned payments (student)', () => {
  const STATUS = {
    paymentId: 'PAY-1001',
    accountStatus: null,
    examAccess: null,
    amount: null,
    currency: null,
    gatewayPaymentId: null,
    paidAt: null,
  };

  beforeEach(() => {
    queryClient.clear();
    sessionStorage.clear();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(0);
    vi.spyOn(authService, 'fetchSession').mockResolvedValue(SESSION_USER);
    signIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows an abandoned payment with the backend reason and retries it as a linked order', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue({
      ...FEE,
      paymentStatus: 'ABANDONED',
      paymentId: 'PAY-1001',
      examCycleId: 'CYCLE-01',
    });
    vi.spyOn(paymentService, 'fetchPaymentStatus').mockResolvedValue({
      ...STATUS,
      paymentStatus: 'ABANDONED',
      retryAllowed: true,
      message: 'Your payment was unsuccessful. You can try again.',
    });
    const create = vi
      .spyOn(paymentService, 'createOrder')
      .mockResolvedValue({ ...ORDER, paymentId: 'PAY-1002' });
    vi.spyOn(paymentGateway, 'open').mockResolvedValue({ kind: 'dismissed' });
    const user = userEvent.setup();
    await renderPayment();

    const card = await feeCard();
    expect(await within(card).findByText('Payment not completed')).toBeInTheDocument();
    expect(
      within(card).getByText(/Your payment was unsuccessful. You can try again./),
    ).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Retry Payment' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ retryPaymentId: 'PAY-1001', examCycleId: 'CYCLE-01' }),
      );
    });
  });

  it('offers no retry when the backend does not allow it', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue({
      ...FEE,
      paymentStatus: 'FAILED',
      paymentId: 'PAY-1001',
    });
    vi.spyOn(paymentService, 'fetchPaymentStatus').mockResolvedValue({
      ...STATUS,
      paymentStatus: 'FAILED',
      retryAllowed: false,
      message: null,
    });
    await renderPayment();

    const card = await feeCard();
    expect(await within(card).findByText(/Retry is not available/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Retry Payment' })).toBeNull();
  });

  it('follows the backend status when an order needs no checkout', async () => {
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
    vi.spyOn(paymentService, 'createOrder').mockResolvedValue({
      ...ORDER,
      orderId: null,
      gatewayKey: null,
      checkoutRequired: false,
    });
    const open = vi.spyOn(paymentGateway, 'open');
    vi.spyOn(paymentService, 'fetchPaymentStatus').mockResolvedValue({
      ...STATUS,
      paymentStatus: 'PENDING',
      retryAllowed: null,
      message: null,
    });
    const user = userEvent.setup();
    await renderPayment();

    await user.click(await screen.findByRole('button', { name: /^Pay Securely/ }));
    expect(await screen.findByText('Payment confirmation in progress')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });

  it('reads gatewayOrderId and checkoutRequired from a retry order', () => {
    expect(
      parsePaymentOrder({
        data: {
          paymentId: 'PAY-1002',
          gatewayOrderId: 'ORDER-1002',
          amount: 1180,
          currency: 'INR',
          checkoutRequired: true,
        },
      }),
    ).toEqual({
      paymentId: 'PAY-1002',
      orderId: 'ORDER-1002',
      amount: 1180,
      currency: 'INR',
      gatewayKey: null,
      checkoutRequired: true,
    });
  });
});
