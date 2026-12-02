import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { contactVerificationService } from '@/services/registration/contact-verification-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';
import { type VerificationChannel, type VerificationStatus } from '@/types/contact-verification';

import { REGISTRATION_PATHS } from '../paths';
import { VERIFICATION_MESSAGES } from '../verification/verification-model';

const POLICY = {
  otpLength: 6,
  ttlSeconds: 600,
  maxAttempts: 3,
  maxResends: 3,
  resendCooldownSeconds: 60,
};

function channel(
  type: VerificationChannel['type'],
  overrides: Partial<VerificationChannel> = {},
): VerificationChannel {
  return {
    type,
    status: 'NOT_SENT',
    failureReason: null,
    destination: type === 'email' ? 'a***@example.com' : '******3210',
    verificationId: null,
    expiresInSeconds: null,
    attemptsRemaining: 3,
    resendsRemaining: 3,
    resendAvailableInSeconds: null,
    ...overrides,
  };
}

function status(email: Partial<VerificationChannel>, mobile: Partial<VerificationChannel> = {}) {
  const channels = [channel('email', email), channel('mobile', mobile)];
  const complete = channels.every((item) => item.status === 'VERIFIED');
  return {
    complete,
    nextStep: complete ? 'PAY_REGISTRATION_FEE' : 'VERIFY_CONTACT',
    channels,
    policy: POLICY,
  } satisfies VerificationStatus;
}

const PENDING_EMAIL = {
  status: 'PENDING' as const,
  verificationId: '0193a7c0-0000-7000-8000-000000000001',
  expiresInSeconds: 600,
  resendAvailableInSeconds: 45,
};

async function renderVerifyPage() {
  await act(() => router.navigate(REGISTRATION_PATHS.VERIFY));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

const emailPanel = async () =>
  (await screen.findByRole('heading', { name: 'Email address' })).closest('section') as HTMLElement;

describe('Verify contact page', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    queryClient.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('explains when this browser has no registration in progress', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockRejectedValue(
      new ApiError('unauthorized', { status: 401, code: 'UNAUTHENTICATED' }),
    );
    await renderVerifyPage();
    expect(await screen.findByText('No registration in progress')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Register' })).toBeInTheDocument();
  });

  it('shows masked destinations and sends the first code on request', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(status({}));
    const send = vi
      .spyOn(contactVerificationService, 'sendOtp')
      .mockResolvedValue(channel('email', PENDING_EMAIL));
    const user = userEvent.setup();
    await renderVerifyPage();

    const panel = await emailPanel();
    expect(within(panel).getByText('a***@example.com')).toBeInTheDocument();
    expect(within(panel).getByText('Not sent')).toBeInTheDocument();
    expect(within(panel).getByText(/valid for 10 minutes/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Send code' }));
    expect(send).toHaveBeenCalledWith('email');
    expect(screen.getByText(/Verify your email address and mobile number/)).toBeInTheDocument();
  });

  it('requires exactly six digits before sending a code for verification', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(status(PENDING_EMAIL));
    const verify = vi.spyOn(contactVerificationService, 'verifyOtp');
    const user = userEvent.setup();
    await renderVerifyPage();

    const panel = await emailPanel();
    expect(within(panel).getByText('Pending')).toBeInTheDocument();
    expect(within(panel).getByText(/It expires in (10:00|9:5\d)/)).toBeInTheDocument();
    const input = within(panel).getByLabelText(/6-digit code/);
    await user.type(input, '12a34');
    expect(input).toHaveValue('1234');
    await user.click(within(panel).getByRole('button', { name: 'Verify' }));
    expect(within(panel).getByText(VERIFICATION_MESSAGES.otpFormat)).toBeInTheDocument();
    expect(verify).not.toHaveBeenCalled();
  });

  it('shows the attempts left from the server after an incorrect code', async () => {
    const fetchStatus = vi
      .spyOn(contactVerificationService, 'fetchStatus')
      .mockResolvedValueOnce(status(PENDING_EMAIL))
      .mockResolvedValue(status({ ...PENDING_EMAIL, attemptsRemaining: 2 }));
    const verify = vi
      .spyOn(contactVerificationService, 'verifyOtp')
      .mockRejectedValue(new ApiError('validation', { status: 400, code: 'OTP_INVALID' }));
    const user = userEvent.setup();
    await renderVerifyPage();

    const panel = await emailPanel();
    await user.type(within(panel).getByLabelText(/6-digit code/), '123 456');
    await user.click(within(panel).getByRole('button', { name: 'Verify' }));

    expect(verify).toHaveBeenCalledWith(PENDING_EMAIL.verificationId, '123456');
    expect(await within(panel).findByText(VERIFICATION_MESSAGES.incorrect(2))).toBeInTheDocument();
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });

  it('keeps resend disabled during the cooldown and enables it when the server allows', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(status(PENDING_EMAIL));
    await renderVerifyPage();
    const panel = await emailPanel();
    expect(within(panel).getByRole('button', { name: 'Resend code' })).toBeDisabled();
    expect(within(panel).getByText(/request a new code in 0:4\d/)).toBeInTheDocument();
    expect(within(panel).getByText(/3 new codes left/)).toBeInTheDocument();
  });

  it('resends a code once the cooldown is over', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(
      status({
        ...PENDING_EMAIL,
        status: 'EXPIRED',
        expiresInSeconds: null,
        resendAvailableInSeconds: 0,
      }),
    );
    const resend = vi
      .spyOn(contactVerificationService, 'resendOtp')
      .mockResolvedValue(channel('email', PENDING_EMAIL));
    const user = userEvent.setup();
    await renderVerifyPage();

    const panel = await emailPanel();
    expect(within(panel).getByText('Expired')).toBeInTheDocument();
    expect(within(panel).queryByLabelText(/6-digit code/)).not.toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Resend code' }));
    expect(resend).toHaveBeenCalledWith(PENDING_EMAIL.verificationId);
  });

  it('says clearly when no new codes are left', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(
      status({
        ...PENDING_EMAIL,
        status: 'FAILED',
        failureReason: 'ATTEMPTS_EXCEEDED',
        attemptsRemaining: 0,
        resendsRemaining: 0,
        expiresInSeconds: null,
        resendAvailableInSeconds: null,
      }),
    );
    await renderVerifyPage();
    const panel = await emailPanel();
    expect(within(panel).getByText('Failed')).toBeInTheDocument();
    expect(within(panel).getByText('No new codes left')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Resend code' })).not.toBeInTheDocument();
  });

  it('shows the next step only when the server reports every contact verified', async () => {
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(
      status({ status: 'VERIFIED' }, { status: 'VERIFIED' }),
    );
    await renderVerifyPage();
    expect(await screen.findByText('Contact details verified')).toBeInTheDocument();
    expect(screen.getAllByText('Verified')).toHaveLength(2);
  });
});
