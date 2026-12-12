import { act, render, screen } from '@testing-library/react';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

// A feature whose page crashes while rendering, to prove the crash stays inside the shell.
vi.mock('@/features/system-settings/routes', () => ({
  systemSettingsModule: {
    id: 'system-settings',
    routes: [
      {
        path: '/app/boom',
        Component: () => {
          throw new Error('boom');
        },
      },
    ],
  },
}));

function renderApp() {
  return render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

function signIn(dashboard: 'SCHOOL_ADMIN' | null = 'SCHOOL_ADMIN') {
  store.dispatch(
    sessionEstablished({
      id: '1',
      displayName: 'Sara Admin',
      roles: dashboard ? [dashboard] : [],
      permissions: dashboard ? ['school-admin-dashboard:view'] : [],
      dashboard,
    }),
  );
}

describe('Route resilience', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
  });

  it('shows a crashed page inside the app shell, keeping navigation and header (M12)', async () => {
    signIn();
    await act(() => router.navigate('/app/boom'));
    renderApp();
    expect(
      await screen.findByRole('heading', { name: 'Something went wrong' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to dashboard' })).toBeInTheDocument();
    // The shell survived: header controls are still rendered.
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Account menu for Sara Admin/ })).toBeInTheDocument();
  });

  it('asks a signed-in user to sign out instead of dropping a reset link (M13)', async () => {
    signIn();
    await act(() => router.navigate('/reset-password?token=abcdefghijklmnopqrstuvwxyz0123456789'));
    renderApp();
    expect(
      await screen.findByRole('heading', { name: 'Sign out to continue' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/signed in as Sara Admin/)).toBeInTheDocument();
    // No redirect, and the token is still in the URL for after the sign-out.
    expect(router.state.location.pathname).toBe('/reset-password');
    expect(router.state.location.search).toContain('token=');
  });

  it('asks a signed-in user to sign out instead of dropping an invitation link (M13)', async () => {
    signIn();
    await act(() => router.navigate('/accept-invitation?token=abcdefghijklmnopqrstuvwxyz0123'));
    renderApp();
    expect(
      await screen.findByRole('heading', { name: 'Sign out to continue' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/accept-invitation');
  });

  it('shows the 403 page inside the app with a way back to the dashboard (M14)', async () => {
    signIn();
    await act(() => router.navigate('/unauthorized'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/app/unauthorized');
    expect(screen.getByRole('button', { name: 'Back to dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
  });

  it('offers sign-out, not a dashboard loop, on the 403 page for a user without a dashboard (M14)', async () => {
    signIn(null);
    await act(() => router.navigate('/app/dashboard'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to dashboard' })).not.toBeInTheDocument();
  });
});
