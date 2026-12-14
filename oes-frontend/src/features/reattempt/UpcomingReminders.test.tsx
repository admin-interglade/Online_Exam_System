import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { parseReminders } from '@/services/engagement/engagement-parsers';
import { studentEngagementService } from '@/services/engagement/engagement-service';
import { RAW_REMINDER } from '@/services/engagement/fixtures';
import { RAW_CYCLE, RAW_ELIGIBLE, RAW_NOT_ELIGIBLE } from '@/services/reattempt/fixtures';
import { parseCycles, parseEligibility } from '@/services/reattempt/reattempt-parsers';
import { reattemptService } from '@/services/reattempt/reattempt-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

vi.setConfig({ testTimeout: 30_000 });

const wrap = (data: unknown) => ({ data });
let fetchReminders: MockInstance<typeof studentEngagementService.fetchReattemptReminders>;

function signIn(permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions,
      dashboard: 'STUDENT',
    }),
  );
}

async function open() {
  await act(() => router.navigate(ROUTES.STUDENT_REATTEMPT));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn(['reattempt:use', 'engagement:use']);
  vi.spyOn(reattemptService, 'fetchEligibility').mockResolvedValue(
    parseEligibility(wrap(RAW_ELIGIBLE)),
  );
  vi.spyOn(reattemptService, 'fetchCycles').mockResolvedValue(parseCycles(wrap([RAW_CYCLE])));
  fetchReminders = vi
    .spyOn(studentEngagementService, 'fetchReattemptReminders')
    .mockResolvedValue(
      parseReminders(
        wrap([
          RAW_REMINDER,
          {
            ...RAW_REMINDER,
            dueOn: '2027-01-20',
            daysBefore: 1,
            status: 'SENT',
            channels: ['SMS'],
          },
        ]),
      ),
    );
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('upcoming reminders panel', () => {
  it('renders the reminders as the server returned them, in order', async () => {
    await open();
    const panel = within(await screen.findByRole('region', { name: 'Upcoming reminders' }));
    const items = panel.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('5 January 2027');
    expect(items[0]).toHaveTextContent('Scheduled');
    expect(items[0]).toHaveTextContent('14 days before');
    expect(items[1]).toHaveTextContent('20 January 2027');
    expect(items[1]).toHaveTextContent('1 day before');
    expect(items[1]).toHaveTextContent('Sent');
    expect(panel.getByRole('link', { name: 'Choose how we remind you' })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_COMMUNICATION_PREFERENCES,
    );
  });

  it('says so when nothing is scheduled', async () => {
    fetchReminders.mockResolvedValue([]);
    await open();
    expect(await screen.findByText('No reminders are scheduled right now.')).toBeVisible();
  });

  it('is not shown, and not requested, for a student who is not eligible', async () => {
    vi.spyOn(reattemptService, 'fetchEligibility').mockResolvedValue(
      parseEligibility(wrap(RAW_NOT_ELIGIBLE)),
    );
    await open();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Upcoming reminders' })).toBeNull();
    expect(fetchReminders).not.toHaveBeenCalled();
  });

  it('is not requested without engagement:use', async () => {
    signIn(['reattempt:use']);
    await open();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Upcoming reminders' })).toBeNull();
    expect(fetchReminders).not.toHaveBeenCalled();
  });

  it('leaves the page working when the reminders cannot be read', async () => {
    fetchReminders.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await open();
    expect(await screen.findByRole('button', { name: 'Register for Next Attempt' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Upcoming reminders' })).toBeNull();
  });
});
