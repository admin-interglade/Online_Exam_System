import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { certificateService } from '@/services/certificates/certificate-service';
import { RAW_PAST, RAW_UPCOMING } from '@/services/my-exams/fixtures';
import { myExamsService, readPast, readUpcoming } from '@/services/my-exams/my-exams-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type MyExams, type PastExam, type UpcomingExam } from '@/types/my-exams';
import * as download from '@/utils/download';

import { MY_EXAMS_PATHS } from './paths';

vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
const PAGE = { page: 1, limit: 10, total: 1, totalPages: 1 };

let fetchSpy: MockInstance<typeof myExamsService.fetchMyExams>;

function upcoming(overrides: Partial<UpcomingExam> = {}): UpcomingExam {
  return { ...readUpcoming(RAW_UPCOMING), ...overrides };
}

function past(overrides: Partial<PastExam> = {}): PastExam {
  return { ...readPast(RAW_PAST), ...overrides };
}

/** A response for the requested tab, with the server clock equal to the device clock. */
function response(lists: { upcoming?: UpcomingExam[]; past?: PastExam[] }): MyExams {
  return {
    serverTime: new Date().toISOString(),
    timezone: 'Asia/Kolkata',
    upcoming: lists.upcoming ? { items: lists.upcoming, pagination: PAGE } : null,
    past: lists.past ? { items: lists.past, pagination: PAGE } : null,
    filters: { levels: [{ level: 'LEVEL_1', levelName: 'Level 1' }], examCycles: ['2026-27'] },
  };
}

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString();

async function open(path: string = MY_EXAMS_PATHS.list) {
  await act(() => router.navigate(path));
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
      displayName: 'Kavya',
      roles: ['STUDENT'],
      permissions: ['exams:read', 'attempts:take'],
      dashboard: 'STUDENT',
    }),
  );
  fetchSpy = vi.spyOn(myExamsService, 'fetchMyExams').mockResolvedValue(response({ upcoming: [] }));
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('my exams: upcoming', () => {
  it('shows a scheduled exam with its window, statuses and a running countdown', async () => {
    fetchSpy.mockResolvedValue(
      response({
        upcoming: [
          upcoming({ startAt: inMinutes(3 * 24 * 60), endAt: inMinutes(3 * 24 * 60 + 60) }),
        ],
      }),
    );
    await open();
    expect(await screen.findByRole('heading', { name: 'My Exams' })).toBeVisible();
    const card = within(await screen.findByRole('article', { name: 'Abacus Championship' }));
    expect(card.getByText('Level 1')).toBeVisible();
    expect(card.getByText('15 Nov 2026')).toBeVisible();
    expect(card.getByText('10:00 AM – 11:00 AM')).toBeVisible();
    expect(card.getByText('Registered')).toBeVisible();
    expect(card.getByText('Eligible')).toBeVisible();
    expect(card.getByText('Starts in')).toBeVisible();
    expect(card.getByRole('timer').textContent).toMatch(/^0[23]d \d{2}h \d{2}m \d{2}s$/);
    // Not started yet: the backend said no, and so does the clock.
    expect(card.getByRole('button', { name: 'Start Exam' })).toBeDisabled();
    expect(card.getByRole('button', { name: 'Add to Calendar' })).toBeEnabled();
    expect(card.getByText('This exam has not started yet.')).toBeVisible();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'upcoming', page: 1, limit: 10 }),
      expect.anything(),
    );
  });

  it('opens the existing exam start page when a live exam is started', async () => {
    const user = userEvent.setup();
    fetchSpy.mockResolvedValue(
      response({
        upcoming: [
          upcoming({
            status: 'LIVE',
            canStart: true,
            action: 'START',
            message: null,
            startAt: inMinutes(-5),
            endAt: inMinutes(55),
          }),
        ],
      }),
    );
    const resume = vi.spyOn(myExamsService, 'resumeExam');
    await open();
    const button = await screen.findByRole('button', { name: 'Start Exam' });
    expect(button).toBeEnabled();
    expect(screen.getByText('Ends in')).toBeVisible();
    await user.click(button);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(MY_EXAMS_PATHS.start('exam-1'));
    });
    expect(resume).not.toHaveBeenCalled();
  });

  it('keeps Start disabled for a student the backend refused, whatever the clock says', async () => {
    fetchSpy.mockResolvedValue(
      response({
        upcoming: [
          upcoming({
            status: 'NOT_ELIGIBLE',
            eligibilityStatus: 'NOT_ELIGIBLE',
            canStart: false,
            action: null,
            message: 'This exam is not for your category.',
            startAt: inMinutes(-5),
            endAt: inMinutes(55),
          }),
        ],
      }),
    );
    await open();
    expect(await screen.findByRole('button', { name: 'Start Exam' })).toBeDisabled();
    expect(screen.getByText('This exam is not for your category.')).toBeVisible();
  });

  it('continues a running attempt once, however often it is clicked', async () => {
    const user = userEvent.setup();
    fetchSpy.mockResolvedValue(
      response({
        upcoming: [
          upcoming({
            status: 'IN_PROGRESS',
            canStart: true,
            action: 'CONTINUE',
            attemptId: 'attempt-9',
            message: null,
            startAt: inMinutes(-10),
            endAt: inMinutes(50),
          }),
        ],
      }),
    );
    let finish: (value: { attemptId: string; examId: string; resumed: boolean }) => void = () =>
      undefined;
    const resume = vi.spyOn(myExamsService, 'resumeExam').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await open();
    const button = await screen.findByRole('button', { name: 'Continue Exam' });
    await user.click(button);
    await user.click(button);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledWith('exam-1', expect.stringMatching(/^[0-9a-f-]{36}$/));
    act(() => {
      finish({ attemptId: 'attempt-9', examId: 'exam-1', resumed: true });
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(MY_EXAMS_PATHS.attempt('attempt-9'));
    });
  });

  it('shows the server’s reason and refreshes when Continue is refused', async () => {
    const user = userEvent.setup();
    fetchSpy.mockResolvedValue(
      response({
        upcoming: [
          upcoming({
            status: 'IN_PROGRESS',
            canStart: true,
            action: 'CONTINUE',
            attemptId: 'attempt-9',
            startAt: inMinutes(-10),
            endAt: inMinutes(50),
          }),
        ],
      }),
    );
    vi.spyOn(myExamsService, 'resumeExam').mockRejectedValue(
      new ApiError('forbidden', {
        status: 403,
        code: 'EXAM_NOT_ELIGIBLE',
        fieldErrors: [{ field: 'SCHEDULE', issue: 'This exam has ended.' }],
      }),
    );
    await open();
    await user.click(await screen.findByRole('button', { name: 'Continue Exam' }));
    expect(await screen.findByText('This exam has ended.')).toBeVisible();
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('downloads the server’s calendar file under its name, one request at a time', async () => {
    const user = userEvent.setup();
    fetchSpy.mockResolvedValue(
      response({ upcoming: [upcoming({ startAt: inMinutes(600), endAt: inMinutes(660) })] }),
    );
    const blob = new Blob(['BEGIN:VCALENDAR'], { type: 'text/calendar' });
    let finish: (value: { blob: Blob; fileName: string }) => void = () => undefined;
    const calendar = vi.spyOn(myExamsService, 'downloadCalendar').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const saved = vi.spyOn(download, 'saveBlob').mockImplementation(() => undefined);
    await open();
    const button = await screen.findByRole('button', { name: 'Add to Calendar' });
    await user.click(button);
    await user.click(button);
    expect(calendar).toHaveBeenCalledTimes(1);
    expect(calendar).toHaveBeenCalledWith('exam-1', 'Abacus Championship');
    act(() => {
      finish({ blob, fileName: 'level-1-abacus-championship.ics' });
    });
    await waitFor(() => {
      expect(saved).toHaveBeenCalledWith(blob, 'level-1-abacus-championship.ics');
    });
  });

  it('says so when there is no upcoming exam', async () => {
    await open();
    expect(await screen.findByText('No upcoming exams')).toBeVisible();
    expect(screen.getByText(/You currently don't have any scheduled exams\./)).toBeVisible();
  });

  it('offers a retry when the list cannot be loaded', async () => {
    const user = userEvent.setup();
    fetchSpy.mockRejectedValue(new ApiError('server', { status: 500 }));
    await open();
    // Server errors are retried twice (with backoff) before the page gives up.
    expect(
      await screen.findByText('Your exams could not be loaded', {}, { timeout: 10_000 }),
    ).toBeVisible();
    fetchSpy.mockResolvedValue(response({ upcoming: [] }));
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No upcoming exams')).toBeVisible();
  });
});

describe('my exams: past', () => {
  it('shows a published result with View Result and Download Scorecard', async () => {
    const user = userEvent.setup();
    fetchSpy.mockResolvedValue(response({ past: [past()] }));
    const opened = vi.spyOn(download, 'openDownloadLink').mockImplementation(() => undefined);
    const scorecard = vi.spyOn(certificateService, 'scorecard').mockResolvedValue({
      attemptId: 'attempt-1',
      scorecardId: 'SC-2026-0001',
      level: 'LEVEL_1',
      downloadUrl: 'https://api.example.test/api/v1/certificates/files/token',
      expiresIn: 300,
    });
    await open(`${MY_EXAMS_PATHS.list}?tab=past`);

    const card = within(await screen.findByRole('article', { name: 'Abacus Championship' }));
    expect(card.getByText('82/100')).toBeVisible();
    expect(card.getByText('82%')).toBeVisible();
    expect(card.getByText('Published')).toBeVisible();
    expect(card.getByText('Qualified')).toBeVisible();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'past' }),
      expect.anything(),
    );

    await user.click(card.getByRole('button', { name: 'Download Scorecard' }));
    await waitFor(() => {
      expect(opened).toHaveBeenCalledWith(
        'https://api.example.test/api/v1/certificates/files/token',
      );
    });
    expect(scorecard).toHaveBeenCalledWith('attempt-1');

    await user.click(card.getByRole('button', { name: 'View Result' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(MY_EXAMS_PATHS.result('attempt-1'));
    });
  });

  it('shows a pending result without marks or result actions', async () => {
    fetchSpy.mockResolvedValue(
      response({
        past: [
          past({
            resultStatus: 'PENDING',
            score: null,
            totalMarks: null,
            percentage: null,
            qualificationStatus: null,
            hasResult: false,
            hasScorecard: false,
          }),
        ],
      }),
    );
    await open(`${MY_EXAMS_PATHS.list}?tab=past`);
    const card = within(await screen.findByRole('article', { name: 'Abacus Championship' }));
    expect(card.getAllByText('Result Pending').length).toBeGreaterThan(0);
    expect(
      card.getByText(
        'Your exam has been completed. The result will be available after it is published.',
      ),
    ).toBeVisible();
    expect(card.queryByText('82/100')).toBeNull();
    expect(card.queryByRole('button', { name: 'View Result' })).toBeNull();
    expect(card.queryByRole('button', { name: 'Download Scorecard' })).toBeNull();
  });

  it('says so when there is no past exam', async () => {
    fetchSpy.mockResolvedValue(response({ past: [] }));
    await open(`${MY_EXAMS_PATHS.list}?tab=past`);
    expect(await screen.findByText('No past exams')).toBeVisible();
    expect(screen.getByText('Your completed exams will appear here.')).toBeVisible();
  });

  it('switches tabs and pages through the server, keeping the tab', async () => {
    const user = userEvent.setup();
    fetchSpy.mockImplementation((query) =>
      Promise.resolve({
        ...response(query.tab === 'past' ? { past: [past()] } : { upcoming: [] }),
        ...(query.tab === 'past'
          ? {
              past: {
                items: [past()],
                pagination: { page: query.page, limit: 10, total: 25, totalPages: 3 },
              },
            }
          : {}),
      }),
    );
    await open();
    await user.click(await screen.findByRole('tab', { name: 'Past Exams' }));
    await screen.findByRole('article', { name: 'Abacus Championship' });
    await user.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ tab: 'past', page: 2 }),
        expect.anything(),
      );
    });
    expect(router.state.location.search).toContain('tab=past');
    expect(router.state.location.search).toContain('page=2');
  });
});
