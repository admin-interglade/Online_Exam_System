import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { FREE_QUIZ_ENTRY } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';

import { CHALLENGE_STAGES, HOW_IT_WORKS } from '../content/challenge-content';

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

  it('renders the hero with the free quiz and student sign-in CTAs', async () => {
    await renderAt('/');
    const hero = await screen.findByRole('region', { name: /Think Fast\./ });
    expect(within(hero).getByRole('link', { name: /Start Free Quiz/ })).toHaveAttribute(
      'href',
      FREE_QUIZ_ENTRY,
    );
    expect(within(hero).getByRole('link', { name: /Student Sign In/ })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('renders the sections in the design order, with the offer hidden until enabled', async () => {
    await renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    const sectionIds = Array.from(document.querySelectorAll('main section[id]')).map(
      (section) => section.id,
    );
    expect(sectionIds).toEqual(['stages', 'stats', 'leaderboard', 'how-it-works', 'get-started']);
  });

  it('shows every stage and every step of how it works', async () => {
    await renderAt('/');
    const stages = await screen.findByRole('region', {
      name: 'Your Mathematics Challenge Starts Here',
    });
    for (const stage of CHALLENGE_STAGES) {
      expect(within(stages).getByRole('heading', { name: stage.title })).toBeInTheDocument();
    }
    const steps = screen.getByRole('region', { name: 'How it works' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(HOW_IT_WORKS.length);
  });

  it('labels the leaderboard as a demo and hides the sample rows from assistive tech', async () => {
    await renderAt('/');
    const board = await screen.findByRole('region', { name: /Who's Rising to the Top/ });
    expect(within(board).getByText(/Demo preview, not real results/)).toBeInTheDocument();
    expect(within(board).queryByRole('listitem')).not.toBeInTheDocument();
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

  it('still describes all three exam levels on the exam levels page', async () => {
    await renderAt('/exam-levels');
    const levels = await screen.findByRole('region', { name: 'Rise through three levels' });
    expect(within(levels).getByText('7 sections')).toBeInTheDocument();
    expect(within(levels).getByText('Only for Level 1 qualifiers')).toBeInTheDocument();
    expect(within(levels).getByText('In person')).toBeInTheDocument();
  });

  it('renders a public information page without signing in', async () => {
    await renderAt('/faq');
    expect(
      await screen.findByRole('heading', { name: 'Frequently asked questions' }),
    ).toBeInTheDocument();
    expect(screen.getByText('No FAQs are currently available.')).toBeInTheDocument();
  });
});
