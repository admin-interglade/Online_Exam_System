import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  DEFAULT_RECOVERY_POLICY,
  passwordRecoveryService,
} from '@/services/auth/password-recovery-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';

import { RECOVERY_MESSAGES } from '../password-recovery-model';

const NEW_PASSWORD = 'a long enough phrase 42';

async function startMobileRecovery(user: ReturnType<typeof userEvent.setup>) {
  vi.spyOn(passwordRecoveryService, 'requestReset').mockResolvedValue({
    method: 'mobile',
    policy: DEFAULT_RECOVERY_POLICY,
  });
  await act(() => router.navigate('/forgot-password'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await user.click(await screen.findByLabelText(/^Email or mobile number/));
  await user.paste('+91 98765 43210');
  await user.click(screen.getByRole('button', { name: 'Send Reset Code' }));
  await screen.findByRole('heading', { name: 'Enter verification code' });
}

async function enterCode(user: ReturnType<typeof userEvent.setup>, code: string) {
  await user.click(screen.getByLabelText(/^6-digit code/));
  await user.paste(code);
  await user.click(screen.getByRole('button', { name: 'Verify & Continue' }));
}

async function choosePassword(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText(/^New password/));
  await user.paste(NEW_PASSWORD);
  await user.click(screen.getByLabelText(/^Confirm new password/));
  await user.paste(NEW_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Update Password' }));
}

describe('Password recovery by mobile', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    queryClient.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('asks for the code, then the password, and sends both in one request', async () => {
    const reset = vi.spyOn(passwordRecoveryService, 'resetPassword').mockResolvedValue();
    const user = userEvent.setup();
    await startMobileRecovery(user);

    await user.click(screen.getByRole('button', { name: 'Verify & Continue' }));
    expect(await screen.findByText(RECOVERY_MESSAGES.otpRequired(6))).toBeInTheDocument();

    await enterCode(user, '482 913');
    expect(await screen.findByText('Step 3 of 3')).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();

    await choosePassword(user);
    expect(await screen.findByRole('heading', { name: 'Password updated' })).toBeInTheDocument();
    expect(reset).toHaveBeenCalledWith({
      method: 'mobile',
      identifier: '+91 98765 43210',
      otp: '482913',
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
  });

  it('goes back to the code step with an empty code when the backend rejects it', async () => {
    vi.spyOn(passwordRecoveryService, 'resetPassword').mockRejectedValue(
      new ApiError('validation', { status: 400, code: 'PASSWORD_RESET_INVALID' }),
    );
    const user = userEvent.setup();
    await startMobileRecovery(user);
    await enterCode(user, '111111');
    await choosePassword(user);

    expect(await screen.findByText(RECOVERY_MESSAGES.codeInvalid)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Enter verification code' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^6-digit code/)).toHaveValue('');
  });
});
