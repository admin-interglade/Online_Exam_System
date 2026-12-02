import { act, render, screen } from '@testing-library/react';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

function renderApp() {
  return render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

describe('App routing', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
  });

  it('redirects a signed-out user from a protected route to the login page', async () => {
    await act(() => router.navigate('/app/dashboard'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('opens the dashboard of the role the backend assigned, inside the admin shell', async () => {
    store.dispatch(
      sessionEstablished({
        id: '1',
        displayName: 'Ada Admin',
        roles: ['ORGANIZATION_ADMIN'],
        permissions: ['organization-admin-dashboard:view'],
        dashboard: 'ORGANIZATION_ADMIN',
      }),
    );
    await act(() => router.navigate('/app/dashboard'));
    renderApp();
    expect(
      await screen.findByRole('heading', { name: 'Organization admin dashboard' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/app/organization-admin');
    // jsdom reports no media matches, so the shell renders its mobile variant.
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Account menu for Ada Admin/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeInTheDocument();
  });

  it('denies a dashboard the user has no permission for', async () => {
    store.dispatch(
      sessionEstablished({
        id: '2',
        displayName: 'Sam Student',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view'],
        dashboard: 'STUDENT',
      }),
    );
    await act(() => router.navigate('/app/portal-admin'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
  });

  it('sends a user without a supported role to the access-denied page', async () => {
    store.dispatch(
      sessionEstablished({
        id: '3',
        displayName: 'No Role',
        roles: [],
        permissions: [],
        dashboard: null,
      }),
    );
    await act(() => router.navigate('/app/dashboard'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
  });

  it('shows the 404 page for unknown public routes', async () => {
    await act(() => router.navigate('/does-not-exist'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
