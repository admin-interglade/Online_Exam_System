import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { authService } from '@/services/auth/auth-service';
import { passwordRecoveryService } from '@/services/auth/password-recovery-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

const NEW_PASSWORD = 'a brand new passphrase 42';

function signInAsAdmin() {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Pat Portal',
      roles: ['PORTAL_ADMIN'],
      permissions: ['portal-admin-dashboard:view'],
      dashboard: 'PORTAL_ADMIN',
      session: {
        rememberMe: false,
        expiresAt: Date.now() + 900_000,
        absoluteExpiresAt: Date.now() + 8 * 3_600_000,
        idleTimeoutSeconds: 900,
        idleWarningSeconds: 60,
        idleTimeoutEnforced: true,
        examInProgress: false,
      },
    }),
  );
}

async function openPage() {
  signInAsAdmin();
  await act(() => router.navigate(ROUTES.ACCOUNT_SECURITY));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByRole('heading', { name: 'Account security' });
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, confirm = NEW_PASSWORD) {
  await user.type(screen.getByLabelText(/^Current password/), 'the old passphrase');
  await user.type(screen.getByLabelText(/^New password/), NEW_PASSWORD);
  await user.type(screen.getByLabelText(/^Confirm new password/), confirm);
  await user.click(screen.getByRole('button', { name: 'Change password' }));
}

describe('Account security page', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    vi.spyOn(authService, 'fetchSession').mockResolvedValue(null);
  });

  it('shows the password requirements and the session policy', async () => {
    await openPage();
    expect(screen.getByRole('list', { name: 'Password requirements' })).toBeInTheDocument();
    expect(screen.getByText('15 minutes')).toBeInTheDocument();
  });

  it('checks the confirmation before calling the backend', async () => {
    const change = vi.spyOn(passwordRecoveryService, 'changePassword');
    await openPage();
    const user = userEvent.setup();
    await fillAndSubmit(user, 'something else entirely');
    expect(await screen.findByText("Passwords don't match.")).toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();
  });

  it('confirms the change and keeps this session', async () => {
    vi.spyOn(passwordRecoveryService, 'changePassword').mockResolvedValue({
      otherSessionsRevoked: 2,
      signInRequired: false,
    });
    await openPage();
    const user = userEvent.setup();
    await fillAndSubmit(user);
    expect(await screen.findByText(/signed out on 2 other devices/)).toBeInTheDocument();
    expect(store.getState().auth.status).toBe('authenticated');
    expect(screen.getByLabelText(/^Current password/)).toHaveValue('');
  });

  it('shows a wrong current password on its field', async () => {
    vi.spyOn(passwordRecoveryService, 'changePassword').mockRejectedValue(
      new ApiError('validation', { status: 400, code: 'CURRENT_PASSWORD_INCORRECT' }),
    );
    await openPage();
    const user = userEvent.setup();
    await fillAndSubmit(user);
    expect(await screen.findByText('Your current password is incorrect.')).toBeInTheDocument();
  });

  it('signs out and explains why when the policy ends this session too', async () => {
    vi.spyOn(passwordRecoveryService, 'changePassword').mockResolvedValue({
      otherSessionsRevoked: 0,
      signInRequired: true,
    });
    await openPage();
    const user = userEvent.setup();
    await fillAndSubmit(user);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText(/signed out everywhere/)).toBeInTheDocument();
    expect(store.getState().auth.user).toBeNull();
  });
});
