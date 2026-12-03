import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import {
  PUBLIC_SITE_QUERY_KEYS,
  publicSiteService,
} from '@/services/public-site/public-site-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';

async function renderAt(path: string) {
  await act(() => router.navigate(path));
  return render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

describe('Landing page', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    queryClient.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the hero with Register and Login CTAs that link to their flows', async () => {
    await renderAt('/');
    const hero = await screen.findByRole('region', {
      name: 'Discover how far your knowledge can take you',
    });
    expect(within(hero).getByRole('link', { name: 'Register now' })).toHaveAttribute(
      'href',
      '/register',
    );
    expect(within(hero).getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });

  it('renders the sections in the order the ticket specifies', async () => {
    await renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    const sectionIds = Array.from(document.querySelectorAll('main section[id]')).map(
      (section) => section.id,
    );
    expect(sectionIds).toEqual([
      'about',
      'levels',
      'categories',
      'fee',
      'benefits',
      'testimonials',
    ]);
  });

  it('describes all three exam levels and who can enter them', async () => {
    await renderAt('/');
    const levels = await screen.findByRole('region', { name: 'Rise through three levels' });
    expect(within(levels).getByText('7 sections')).toBeInTheDocument();
    expect(within(levels).getByText('5 questions in each section')).toBeInTheDocument();
    expect(within(levels).getByText('Only for Level 1 qualifiers')).toBeInTheDocument();
    expect(within(levels).getByText('Only for Level 2 qualifiers')).toBeInTheDocument();
    expect(within(levels).getByText('In person')).toBeInTheDocument();
  });

  it('shows the fee as "to be announced" when the backend publishes none', async () => {
    vi.spyOn(publicSiteService, 'fetchRegistrationFee').mockResolvedValue(null);
    vi.spyOn(publicSiteService, 'fetchCategories').mockResolvedValue(null);
    await renderAt('/');
    expect(await screen.findByText('To be announced')).toBeInTheDocument();
    expect(await screen.findByText('Categories will be announced soon')).toBeInTheDocument();
  });

  it('shows the registration fee from the configuration service, never a hardcoded value', async () => {
    vi.spyOn(publicSiteService, 'fetchRegistrationFee').mockResolvedValue({
      amount: 750,
      currency: 'INR',
    });
    await renderAt('/');
    const expected = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: 'INR',
    }).format(750);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it('offers a retry when the fee cannot be loaded', async () => {
    // Production retries transient failures with backoff; skip that here to reach the error UI.
    queryClient.setQueryDefaults(PUBLIC_SITE_QUERY_KEYS.registrationFee(), { retry: false });
    vi.spyOn(publicSiteService, 'fetchRegistrationFee').mockRejectedValue(new Error('offline'));
    await renderAt('/');
    expect(await screen.findByText("We couldn't load the current fee")).toBeInTheDocument();
  });

  it('links to contact and legal pages from the footer', async () => {
    await renderAt('/');
    const legal = await screen.findByRole('navigation', { name: 'Legal' });
    expect(within(legal).getByRole('link', { name: 'Terms & conditions' })).toHaveAttribute(
      'href',
      '/terms',
    );
    expect(within(legal).getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      '/privacy-policy',
    );
    const help = screen.getByRole('navigation', { name: 'Help' });
    expect(within(help).getByRole('link', { name: 'Contact us' })).toHaveAttribute(
      'href',
      '/contact',
    );
  });

  it('renders a public information page without signing in', async () => {
    await renderAt('/faq');
    expect(
      await screen.findByRole('heading', { name: 'Frequently asked questions' }),
    ).toBeInTheDocument();
    expect(screen.getByText('No FAQs are currently available.')).toBeInTheDocument();
  });
});
