import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { STORAGE_KEYS } from '@/constants/storage-keys';
import { authService } from '@/services/auth/auth-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

async function openDashboardAsAdmin() {
  store.dispatch(
    sessionEstablished({
      id: 'admin-2',
      displayName: 'Sam School',
      roles: ['SCHOOL_ADMIN'],
      permissions: ['school-admin-dashboard:view'],
      dashboard: 'SCHOOL_ADMIN',
    }),
  );
  await act(() => router.navigate('/app/dashboard'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByRole('heading', { name: 'School admin dashboard' });
}

async function signOut() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Account menu for Sam School/ }));
  await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
}

describe('Sign out', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    window.localStorage.removeItem(STORAGE_KEYS.PENDING_SIGN_OUT);
    vi.spyOn(authService, 'fetchSession').mockResolvedValue(null);
  });

  it('revokes the server session, clears the user and shows the login page', async () => {
    const logout = vi.spyOn(authService, 'logoutConfirmed').mockResolvedValue(true);
    await openDashboardAsAdmin();
    await signOut();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.getByText('You have signed out. Sign in again to continue.')).toBeVisible();
    expect(screen.queryByText('Sam School')).not.toBeInTheDocument();
    expect(store.getState().auth.user).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.PENDING_SIGN_OUT)).toBeNull();
    // The protected page is gone for good: navigating back lands on the login page again.
    await act(() => router.navigate('/app/dashboard'));
    expect(router.state.location.pathname).toBe('/login');
  });

  it('does not pretend the server signed out when it could not be reached', async () => {
    vi.spyOn(authService, 'logoutConfirmed').mockResolvedValue(false);
    await openDashboardAsAdmin();
    await signOut();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(await screen.findByText(/couldn't reach the server to end your session/)).toBeVisible();
    expect(store.getState().auth.user).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.PENDING_SIGN_OUT)).toBe('1');
  });

  it('offers account security in the account menu', async () => {
    await openDashboardAsAdmin();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Account menu for Sam School/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Account security' }));
    expect(await screen.findByRole('heading', { name: 'Account security' })).toBeInTheDocument();
  });
});
