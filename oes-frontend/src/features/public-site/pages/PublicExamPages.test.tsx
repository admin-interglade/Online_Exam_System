import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  PUBLIC_SITE_QUERY_KEYS,
  publicSiteService,
} from '@/services/public-site/public-site-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';
import { type EligibilityFormOptions, type PublicExamSchedule } from '@/types/public-site';

async function renderAt(path: string) {
  await act(() => router.navigate(path));
  return render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

function schedule(overrides: Partial<PublicExamSchedule>): PublicExamSchedule {
  return {
    id: 'open',
    name: 'Spring qualifier',
    level: { id: 'l1', name: 'Level 1' },
    categories: [],
    examStartsAt: '2027-03-10T04:30:00Z',
    examEndsAt: '2027-03-11T11:30:00Z',
    registrationOpensAt: '2027-01-01T03:30:00Z',
    registrationClosesAt: '2027-02-20T18:29:00Z',
    timeZone: 'Asia/Kolkata',
    status: 'registration-open',
    canRegister: true,
    ...overrides,
  };
}

const SCHEDULES = [
  schedule({}),
  schedule({
    id: 'final',
    name: 'National final',
    level: { id: 'l3', name: 'Level 3' },
    examStartsAt: '2027-06-01T04:30:00Z',
    examEndsAt: '2027-06-01T11:30:00Z',
    registrationOpensAt: null,
    status: 'upcoming',
    canRegister: false,
  }),
];

const OPTIONS: EligibilityFormOptions = {
  grades: [
    { id: 'g4', name: 'Grade 4' },
    { id: 'g1', name: 'Grade 1' },
  ],
  examSpecific: true,
  exams: [{ id: 'open', name: 'Spring qualifier' }],
};

beforeEach(() => {
  store.dispatch(sessionCleared());
  queryClient.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Exam calendar page', () => {
  it('lists published exams with their status, dates and time zone', async () => {
    vi.spyOn(publicSiteService, 'fetchExamSchedules').mockResolvedValue(SCHEDULES);
    await renderAt('/exam-calendar');

    const open = await screen.findByRole('article', { name: 'Spring qualifier' });
    expect(within(open).getByText('Registration open')).toBeInTheDocument();
    expect(within(open).getByText('Registration deadline')).toBeInTheDocument();
    expect(within(open).getByText('Asia/Kolkata', { exact: false })).toBeInTheDocument();
    expect(
      within(open).getByRole('link', { name: 'Register for Spring qualifier' }),
    ).toHaveAttribute('href', '/register?exam=open');

    const final = screen.getByRole('article', { name: 'National final' });
    expect(within(final).getByText('Upcoming')).toBeInTheDocument();
    expect(within(final).getByText('To be announced')).toBeInTheDocument();
    expect(within(final).queryByRole('link', { name: /register/i })).not.toBeInTheDocument();
  });

  it('filters by level using options built from the data', async () => {
    const user = userEvent.setup();
    vi.spyOn(publicSiteService, 'fetchExamSchedules').mockResolvedValue(SCHEDULES);
    await renderAt('/exam-calendar');
    await screen.findByRole('article', { name: 'Spring qualifier' });

    await user.click(screen.getByRole('combobox', { name: 'Exam level' }));
    await user.click(screen.getByRole('option', { name: 'Level 3' }));

    expect(screen.queryByRole('article', { name: 'Spring qualifier' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'National final' })).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 2 examinations')).toBeInTheDocument();
  });

  it('shows an empty state when nothing is published', async () => {
    vi.spyOn(publicSiteService, 'fetchExamSchedules').mockResolvedValue([]);
    await renderAt('/exam-calendar');
    expect(await screen.findByText('No examinations are scheduled yet')).toBeInTheDocument();
  });

  it('offers a retry when the calendar cannot be loaded', async () => {
    queryClient.setQueryDefaults(PUBLIC_SITE_QUERY_KEYS.examSchedules(), { retry: false });
    vi.spyOn(publicSiteService, 'fetchExamSchedules').mockRejectedValue(new Error('offline'));
    await renderAt('/exam-calendar');
    expect(await screen.findByText("We couldn't load the exam calendar")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

async function fillForm(user: ReturnType<typeof userEvent.setup>, dob: string, grade: string) {
  const dateInput = await screen.findByRole('textbox', { name: /date of birth/i });
  await user.clear(dateInput);
  await user.type(dateInput, dob);
  await user.tab();
  await user.click(screen.getByRole('combobox', { name: /current grade/i }));
  await user.click(screen.getByRole('option', { name: grade }));
  await user.click(screen.getByRole('combobox', { name: /^exam/i }));
  await user.click(screen.getByRole('option', { name: 'Spring qualifier' }));
}

describe('Eligibility checker', () => {
  beforeEach(() => {
    vi.spyOn(publicSiteService, 'fetchEligibilityOptions').mockResolvedValue(OPTIONS);
  });

  it('explains every missing field instead of submitting', async () => {
    const user = userEvent.setup();
    const check = vi.spyOn(publicSiteService, 'checkEligibility');
    await renderAt('/eligibility');
    await user.click(await screen.findByRole('button', { name: 'Check eligibility' }));

    expect(screen.getByText('Enter your date of birth.')).toBeInTheDocument();
    expect(screen.getByText('Select your current grade.')).toBeInTheDocument();
    expect(screen.getByText('Select the exam you want to check.')).toBeInTheDocument();
    expect(check).not.toHaveBeenCalled();
  });

  it('rejects a date of birth in the future', async () => {
    const user = userEvent.setup();
    await renderAt('/eligibility');
    const dateInput = await screen.findByRole('textbox', { name: /date of birth/i });
    await user.type(dateInput, '01/01/2999');
    await user.tab();
    expect(screen.getByText("Date of birth can't be in the future.")).toBeInTheDocument();
  });

  it('sends the details to the backend and shows its category and next steps', async () => {
    const user = userEvent.setup();
    const check = vi.spyOn(publicSiteService, 'checkEligibility').mockResolvedValue({
      outcome: 'eligible',
      category: { id: 'c1', name: 'Category A · Junior', description: null },
      explanation: 'Grade 4 students aged 9 compete in Category A.',
      nextSteps: ['Register before the deadline.'],
      canRegister: true,
    });
    await renderAt('/eligibility');
    await fillForm(user, '01/15/2017', 'Grade 4');
    await user.click(screen.getByRole('button', { name: 'Check eligibility' }));

    expect(check).toHaveBeenCalledWith({
      dateOfBirth: '2017-01-15',
      gradeId: 'g4',
      examId: 'open',
    });
    const heading = await screen.findByRole('heading', { name: "You're eligible" });
    expect(heading).toHaveFocus();
    expect(screen.getByText('Category A · Junior')).toBeInTheDocument();
    expect(screen.getByText('Register before the deadline.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: /current grade/i }));
    await user.click(screen.getByRole('option', { name: 'Grade 1' }));
    expect(screen.getByText(/your details have changed/i)).toBeInTheDocument();
  });

  it('shows no category when the backend has no matching rule', async () => {
    const user = userEvent.setup();
    vi.spyOn(publicSiteService, 'checkEligibility').mockResolvedValue({
      outcome: 'no-category',
      category: null,
      explanation: 'No exam category is configured for Grade 1.',
      nextSteps: [],
      canRegister: false,
    });
    await renderAt('/eligibility');
    await fillForm(user, '01/15/2020', 'Grade 1');
    await user.click(screen.getByRole('button', { name: 'Check eligibility' }));

    expect(
      await screen.findByRole('heading', { name: 'No matching category' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your category')).not.toBeInTheDocument();
    // Only the page's general call to action remains; the result offers no registration.
    expect(screen.getAllByRole('link', { name: 'Register now' })).toHaveLength(1);
  });

  it('explains when the backend rejects the details', async () => {
    const user = userEvent.setup();
    vi.spyOn(publicSiteService, 'checkEligibility').mockRejectedValue(
      new ApiError('validation', { status: 422 }),
    );
    await renderAt('/eligibility');
    await fillForm(user, '01/15/2017', 'Grade 4');
    await user.click(screen.getByRole('button', { name: 'Check eligibility' }));
    expect(
      await screen.findByText("We couldn't check eligibility with these details"),
    ).toBeInTheDocument();
  });

  it('says the checker is not open yet when no rules are published', async () => {
    vi.spyOn(publicSiteService, 'fetchEligibilityOptions').mockResolvedValue(null);
    await renderAt('/eligibility');
    expect(await screen.findByText('The eligibility checker will open soon')).toBeInTheDocument();
  });
});
