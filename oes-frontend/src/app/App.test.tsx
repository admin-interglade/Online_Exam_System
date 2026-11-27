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

  it('renders the admin shell for an authenticated user', async () => {
    store.dispatch(
      sessionEstablished({ id: '1', displayName: 'Ada Admin', roles: [], permissions: [] }),
    );
    await act(() => router.navigate('/app/dashboard'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    // jsdom reports no media matches, so the shell renders its mobile variant.
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Account menu for Ada Admin/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeInTheDocument();
  });

  it('shows the 404 page for unknown public routes', async () => {
    await act(() => router.navigate('/does-not-exist'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
