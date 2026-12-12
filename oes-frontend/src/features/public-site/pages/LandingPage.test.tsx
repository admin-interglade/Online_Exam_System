import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { FREE_QUIZ_ENTRY } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { publicSiteService } from '@/services/public-site/public-site-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';
import { type PublicExamSchedule } from '@/types/public-site';

import { competitionOpening, openingText } from '../components/leaderboard-model';
import { CHALLENGE_STAGES, HOW_IT_WORKS } from '../content/challenge-content';

function schedule(overrides: Partial<PublicExamSchedule>): PublicExamSchedule {
  return {
    id: 'e1',
    name: 'Winter Olympiad',
    level: { id: 'l1', name: 'Level 1' },
    categories: [],
    examStartsAt: '2026-12-15T04:30:00Z',
    examEndsAt: '2026-12-15T06:30:00Z',
    registrationOpensAt: null,
    registrationClosesAt: '2026-12-14T18:29:00Z',
    timeZone: 'Asia/Kolkata',
    status: 'registration-open',
    canRegister: true,
    ...overrides,
  };
}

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

  it('shows the opening date from the published schedule and no dead ranking link (M19)', async () => {
    vi.spyOn(publicSiteService, 'fetchExamSchedules').mockResolvedValue([
      schedule({ examStartsAt: '2099-01-20T04:30:00Z', examEndsAt: '2099-01-20T06:30:00Z' }),
    ]);
    await renderAt('/');
    const board = await screen.findByRole('region', { name: /Who's Rising to the Top\?/ });
    // Once for screen readers, once in the visible badge.
    expect(await within(board).findAllByText(/Opens (20 Jan|Jan 20,) 2099/)).toHaveLength(2);
    expect(board).not.toHaveTextContent('2 October');
    expect(within(board).queryByRole('link', { name: /View Live Ranking/ })).toBeNull();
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

describe('leaderboard opening (M19)', () => {
  const now = new Date('2026-12-10T00:00:00Z');

  it('picks the earliest exam that has not started', () => {
    const opening = competitionOpening(
      [
        schedule({
          id: 'b',
          examStartsAt: '2027-02-01T04:30:00Z',
          examEndsAt: '2027-02-01T06:30:00Z',
        }),
        schedule({ id: 'a', examStartsAt: '2026-12-15T04:30:00Z' }),
        schedule({
          id: 'old',
          examStartsAt: '2026-10-02T04:30:00Z',
          examEndsAt: '2026-10-02T06:30:00Z',
          status: 'completed',
        }),
      ],
      now,
    );
    expect(opening).toEqual({
      kind: 'upcoming',
      startsAt: '2026-12-15T04:30:00Z',
      timeZone: 'Asia/Kolkata',
    });
    expect(openingText(opening, 'en-GB')).toBe('Opens 15 Dec 2026');
  });

  it('says the competition is under way while a window is open', () => {
    const live = schedule({
      examStartsAt: '2026-12-09T00:00:00Z',
      examEndsAt: '2026-12-11T00:00:00Z',
    });
    expect(openingText(competitionOpening([live], now))).toBe('Competition under way');
  });

  it('never shows a past date: only finished exams, or none, means no date', () => {
    const past = schedule({
      examStartsAt: '2026-10-02T04:30:00Z',
      examEndsAt: '2026-10-02T06:30:00Z',
    });
    expect(openingText(competitionOpening([past], now))).toBe('Dates announced soon');
    expect(openingText(competitionOpening(null, now))).toBe('Dates announced soon');
  });
});
