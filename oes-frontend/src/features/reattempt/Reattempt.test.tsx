import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { registerPaymentGateway } from '@/services/payments/gateway-port';
import { paymentService } from '@/services/payments/payment-service';
import {
  RAW_CYCLE,
  RAW_ELIGIBLE,
  RAW_NOT_ELIGIBLE,
  RAW_PAID_FEE,
  RAW_PENDING,
  RAW_REGISTERED,
  RAW_REGISTRATION_STATUS,
} from '@/services/reattempt/fixtures';
import {
  parseCycles,
  parseEligibility,
  parseRegistration,
  parseRegistrationStatus,
} from '@/services/reattempt/reattempt-parsers';
import { reattemptService } from '@/services/reattempt/reattempt-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

import { REATTEMPT_CONTENT } from './content/reattempt-content';

vi.setConfig({ testTimeout: 30_000 });

const wrap = (data: unknown) => ({ data });
const eligibility = (raw: unknown) => parseEligibility(wrap(raw));
const registrationStatus = (raw: Record<string, unknown> = {}) =>
  parseRegistrationStatus(wrap({ ...RAW_REGISTRATION_STATUS, ...raw }));

const PAID = { ...RAW_ELIGIBLE, fee: RAW_PAID_FEE };
const PAID_CYCLE = { ...RAW_CYCLE, fee: RAW_PAID_FEE };

let fetchEligibility: MockInstance<typeof reattemptService.fetchEligibility>;
let fetchCycles: MockInstance<typeof reattemptService.fetchCycles>;
let fetchRegistration: MockInstance<typeof reattemptService.fetchRegistration>;

async function open() {
  await act(() => router.navigate(ROUTES.STUDENT_REATTEMPT));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions: ['reattempt:use'],
      dashboard: 'STUDENT',
    }),
  );
  fetchEligibility = vi
    .spyOn(reattemptService, 'fetchEligibility')
    .mockResolvedValue(eligibility(RAW_ELIGIBLE));
  fetchCycles = vi
    .spyOn(reattemptService, 'fetchCycles')
    .mockResolvedValue(parseCycles(wrap([RAW_CYCLE])));
  fetchRegistration = vi
    .spyOn(reattemptService, 'fetchRegistration')
    .mockResolvedValue(registrationStatus());
});

afterEach(() => {
  vi.restoreAllMocks();
  registerPaymentGateway(null);
  store.dispatch(sessionCleared());
});

describe('eligible state', () => {
  it('shows only what the server sent: last attempt, next exam, attempts and fee', async () => {
    await open();
    expect(
      await screen.findByRole('heading', { name: REATTEMPT_CONTENT.eligible.title }),
    ).toBeVisible();
    expect(screen.getByText(/48\.5%/)).toBeVisible();
    expect(screen.getByText(/Not qualified yet/)).toBeVisible();
    expect(screen.getByText('Level 1 Mathematics Olympiad, Cycle 2')).toBeVisible();
    expect(screen.getByText('10 January 2027')).toBeVisible();
    expect(screen.getByText('1 of 3 used, 2 remaining')).toBeVisible();
    expect(screen.getAllByText('Free').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Register for Next Attempt' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'See my exam history' })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_EXAM_HISTORY,
    );
  });

  it('shows the amount when a fee is due', async () => {
    fetchEligibility.mockResolvedValue(eligibility(PAID));
    fetchCycles.mockResolvedValue(parseCycles(wrap([PAID_CYCLE])));
    await open();
    expect((await screen.findAllByText(/500\.00/)).length).toBeGreaterThan(0);
  });
});

describe('free registration', () => {
  it('asks to confirm, registers once, then shows the confirmation', async () => {
    const user = userEvent.setup();
    const register = vi
      .spyOn(reattemptService, 'register')
      .mockResolvedValue(parseRegistration(wrap(RAW_REGISTERED)));
    await open();
    await user.click(await screen.findByRole('button', { name: 'Register for Next Attempt' }));
    expect(register).not.toHaveBeenCalled();
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, register me' }),
    );
    expect(
      await screen.findByRole('heading', { name: REATTEMPT_CONTENT.registration.registeredTitle }),
    ).toBeVisible();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('exam-2', expect.stringMatching(/^[\w-]{8,100}$/));
  });

  it('does not register when the student chooses Not now', async () => {
    const user = userEvent.setup();
    const register = vi.spyOn(reattemptService, 'register');
    await open();
    await user.click(await screen.findByRole('button', { name: 'Register for Next Attempt' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Not now' }),
    );
    expect(register).not.toHaveBeenCalled();
  });
});

describe('paid registration', () => {
  function gateway(outcome: 'completed' | 'dismissed') {
    const open = vi.fn().mockResolvedValue(
      outcome === 'completed'
        ? {
            kind: 'completed',
            result: { gatewayOrderId: 'order_9', gatewayPaymentId: 'pay_9', signature: 'sig' },
          }
        : { kind: 'dismissed' },
    );
    registerPaymentGateway(() => Promise.resolve({ open }));
    return open;
  }

  beforeEach(() => {
    fetchEligibility.mockResolvedValue(eligibility(PAID));
    fetchCycles.mockResolvedValue(parseCycles(wrap([PAID_CYCLE])));
  });

  it('registers, hands the returned order to the checkout and waits for REGISTERED', async () => {
    const user = userEvent.setup();
    const openGateway = gateway('completed');
    let paid = false;
    vi.spyOn(reattemptService, 'register').mockResolvedValue(parseRegistration(wrap(RAW_PENDING)));
    const verify = vi.spyOn(paymentService, 'verifyPayment').mockImplementation(() => {
      paid = true;
      return Promise.resolve({ paymentStatus: 'SUCCESS', accountStatus: null, examAccess: null });
    });
    fetchRegistration.mockImplementation(() =>
      Promise.resolve(
        registrationStatus(
          paid
            ? { status: 'REGISTERED', paymentStatus: 'PAID' }
            : { status: 'PENDING_PAYMENT', paymentStatus: 'PENDING' },
        ),
      ),
    );
    await open();
    await user.click(await screen.findByRole('button', { name: 'Register for Next Attempt' }));

    expect(
      await screen.findByRole('heading', { name: REATTEMPT_CONTENT.registration.registeredTitle }),
    ).toBeVisible();
    expect(openGateway).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: 'PAY-9', orderId: 'order_9', amount: 500 }),
      expect.anything(),
    );
    expect(verify).toHaveBeenCalledWith({
      paymentId: 'PAY-9',
      gatewayOrderId: 'order_9',
      gatewayPaymentId: 'pay_9',
      signature: 'sig',
    });
  });

  it('keeps a held place when the payment window is closed and offers to continue', async () => {
    const user = userEvent.setup();
    gateway('dismissed');
    vi.spyOn(reattemptService, 'register').mockResolvedValue(parseRegistration(wrap(RAW_PENDING)));
    fetchRegistration.mockResolvedValue(
      registrationStatus({ status: 'PENDING_PAYMENT', paymentStatus: 'PENDING' }),
    );
    await open();
    await user.click(await screen.findByRole('button', { name: 'Register for Next Attempt' }));
    expect(await screen.findByText(REATTEMPT_CONTENT.notices.cancelled)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeEnabled();
  });

  it('sends one request for a double click', async () => {
    const user = userEvent.setup();
    gateway('dismissed');
    let release: (value: ReturnType<typeof parseRegistration>) => void = () => undefined;
    const register = vi.spyOn(reattemptService, 'register').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await open();
    await user.dblClick(await screen.findByRole('button', { name: 'Register for Next Attempt' }));
    await act(async () => {
      release(parseRegistration(wrap(RAW_PENDING)));
      await Promise.resolve();
    });
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('reuses the same Idempotency-Key when the student retries after an error', async () => {
    const user = userEvent.setup();
    gateway('dismissed');
    const register = vi
      .spyOn(reattemptService, 'register')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue(parseRegistration(wrap(RAW_PENDING)));
    await open();
    const button = await screen.findByRole('button', { name: 'Register for Next Attempt' });
    await user.click(button);
    expect(await screen.findByText(REATTEMPT_CONTENT.notices.registerError)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Register for Next Attempt' }));
    await waitFor(() => {
      expect(register).toHaveBeenCalledTimes(2);
    });
    expect(register.mock.calls[1]?.[1]).toBe(register.mock.calls[0]?.[1]);
  });

  it('offers a kind retry through create-order after a payment that did not go through', async () => {
    const user = userEvent.setup();
    fetchEligibility.mockResolvedValue(
      eligibility({
        ...PAID,
        eligible: false,
        reasonCode: 'ACTIVE_REGISTRATION_EXISTS',
        message: 'You already have a registration for the next exam.',
        activeRegistration: { registrationId: 'reg-1', status: 'PAYMENT_FAILED' },
      }),
    );
    fetchRegistration.mockResolvedValue(
      registrationStatus({ status: 'PAYMENT_FAILED', paymentStatus: 'FAILED' }),
    );
    const openGateway = gateway('dismissed');
    const createOrder = vi.spyOn(reattemptService, 'createOrder').mockResolvedValue({
      registrationId: 'reg-1',
      payment: {
        paymentId: 'PAY-10',
        orderId: 'order_10',
        amount: 500,
        currency: 'INR',
        gatewayKey: null,
        checkoutRequired: true,
      },
    });
    await open();
    expect(
      await screen.findByText(REATTEMPT_CONTENT.registration.paymentIssueMessage),
    ).toBeVisible();
    expect(screen.queryByText(/failed/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try payment again' }));
    await waitFor(() => {
      expect(createOrder).toHaveBeenCalledWith('exam-2');
    });
    expect(openGateway).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: 'PAY-10' }),
      expect.anything(),
    );
  });
});

describe('exam choice', () => {
  it('lets the student pick another cycle and registers for that exam', async () => {
    const user = userEvent.setup();
    fetchCycles.mockResolvedValue(
      parseCycles(wrap([RAW_CYCLE, { ...RAW_CYCLE, examId: 'exam-3', name: 'Level 1, Cycle 3' }])),
    );
    const register = vi
      .spyOn(reattemptService, 'register')
      .mockResolvedValue(parseRegistration(wrap(RAW_REGISTERED)));
    await open();
    await user.click(await screen.findByRole('radio', { name: /Cycle 3/ }));
    await user.click(screen.getByRole('button', { name: 'Register for Next Attempt' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, register me' }),
    );
    await waitFor(() => {
      expect(register).toHaveBeenCalledWith('exam-3', expect.any(String));
    });
  });

  it('shows no chooser for a single cycle', async () => {
    await open();
    await screen.findByRole('heading', { name: REATTEMPT_CONTENT.eligible.title });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});

describe('not eligible', () => {
  const NOT_ELIGIBLE = (reasonCode: string, message: string, extra: object = {}) =>
    eligibility({
      ...RAW_NOT_ELIGIBLE,
      reasonCode,
      message,
      nextEligibleExam: null,
      fee: null,
      ...extra,
    });

  it('shows the cooling period with its date', async () => {
    fetchEligibility.mockResolvedValue(
      NOT_ELIGIBLE('COOLING_PERIOD_NOT_COMPLETED', 'You can register after a short break.'),
    );
    await open();
    expect(
      await screen.findByRole('heading', { name: 'Your next attempt opens soon' }),
    ).toBeVisible();
    expect(screen.getByText('You can register after a short break.')).toBeVisible();
    expect(screen.getByText('Your next attempt opens on 1 December 2026.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Register for Next Attempt' })).toBeNull();
    expect(fetchCycles).not.toHaveBeenCalled();
  });

  it.each([
    ['MAX_ATTEMPTS_REACHED', 'You have used all your attempts.', "You've used all your attempts"],
    ['ADMIN_APPROVAL_REQUIRED', 'Your request needs approval.', 'Approval is needed first'],
    ['NO_ELIGIBLE_CYCLE', 'No exam is open right now.', 'No exam is open right now'],
    ['NO_PREVIOUS_ATTEMPT', 'Take Level 1 first.', 'Your first attempt comes first'],
    ['RESULT_NOT_PUBLISHED', 'Your result is pending.', 'Your result is on its way'],
    ['SOMETHING_NEW', 'A message from the server.', 'Another attempt is not available yet'],
  ])('shows the server message and kind guidance for %s', async (code, message, title) => {
    fetchEligibility.mockResolvedValue(NOT_ELIGIBLE(code, message));
    await open();
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Register for Next Attempt' })).toBeNull();
  });

  it('links an already qualified student to Level 2', async () => {
    fetchEligibility.mockResolvedValue(
      NOT_ELIGIBLE('ALREADY_QUALIFIED', 'You have already qualified for Level 2.'),
    );
    await open();
    expect(await screen.findByRole('link', { name: 'Go to Level 2' })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_LEVEL_2,
    );
  });

  it('shows the status of an active registration and lets the student continue payment', async () => {
    fetchEligibility.mockResolvedValue(
      NOT_ELIGIBLE('ACTIVE_REGISTRATION_EXISTS', 'You already have a registration.', {
        activeRegistration: { registrationId: 'reg-1', status: 'PENDING_PAYMENT' },
      }),
    );
    fetchRegistration.mockResolvedValue(
      registrationStatus({ status: 'PENDING_PAYMENT', paymentStatus: 'PENDING' }),
    );
    await open();
    expect(
      await screen.findByRole('heading', { name: REATTEMPT_CONTENT.registration.pendingTitle }),
    ).toBeVisible();
    expect(screen.getByText('Payment pending')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeEnabled();
  });

  it('shows a calm error with a retry when eligibility cannot be loaded', async () => {
    fetchEligibility.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await open();
    expect(await screen.findByText(REATTEMPT_CONTENT.loadError.title)).toBeVisible();
  });
});
