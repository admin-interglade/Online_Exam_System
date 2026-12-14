import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { RAW_HISTORY } from '@/services/reattempt/fixtures';
import { parseAttemptHistory } from '@/services/reattempt/reattempt-parsers';
import { reattemptService } from '@/services/reattempt/reattempt-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

vi.setConfig({ testTimeout: 30_000 });

let fetchHistory: MockInstance<typeof reattemptService.fetchAttemptHistory>;

async function open() {
  await act(() => router.navigate(ROUTES.STUDENT_EXAM_HISTORY));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions: ['reattempt:use'],
      dashboard: 'STUDENT',
    }),
  );
  fetchHistory = vi
    .spyOn(reattemptService, 'fetchAttemptHistory')
    .mockResolvedValue(parseAttemptHistory({ data: RAW_HISTORY }));
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('exam history', () => {
  it('lists each attempt, with a published result and a pending one', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'Exam history' })).toBeVisible();
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    // Header row plus two attempts.
    expect(rows).toHaveLength(3);

    const first = within(rows[1] as HTMLElement);
    expect(first.getByText('Attempt 1')).toBeVisible();
    expect(first.getByText('Level 1 Mathematics Olympiad')).toBeVisible();
    expect(first.getByText('48.5%')).toBeVisible();
    expect(first.getByText('Not qualified yet')).toBeVisible();
    expect(first.getByText('120')).toBeVisible();

    const second = within(rows[2] as HTMLElement);
    expect(second.getByText('Attempt 2')).toBeVisible();
    expect(second.getByText('Result pending')).toBeVisible();
    expect(second.queryByText('60%')).not.toBeInTheDocument();
    expect(second.queryByText('Qualified')).not.toBeInTheDocument();
    expect(second.queryByText('12')).not.toBeInTheDocument();
  });

  it('is read-only: no buttons that change anything', async () => {
    await open();
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: /register|save|delete/i })).toBeNull();
    expect(fetchHistory).toHaveBeenCalledTimes(1);
  });

  it('links to the next attempt page', async () => {
    await open();
    expect(await screen.findByRole('link', { name: 'Ready for another attempt?' })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_REATTEMPT,
    );
  });

  it('shows a friendly empty state', async () => {
    fetchHistory.mockResolvedValue([]);
    await open();
    expect(await screen.findByText('No attempts yet')).toBeVisible();
  });

  it('shows a retry when the history cannot be loaded', async () => {
    fetchHistory.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await open();
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeVisible();
  });
});
