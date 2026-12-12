import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examEvaluationService } from '@/services/exam-evaluation/exam-evaluation-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type PublishedResult, type ResultWaiting } from '@/types/exam-evaluation';

import { STUDENT_EXAM_RUNNER_PATHS } from './paths';

vi.setConfig({ testTimeout: 30_000 });

const ATTEMPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const URL = STUDENT_EXAM_RUNNER_PATHS.result(ATTEMPT_ID);

const PROCESSING: ResultWaiting = {
  attemptId: ATTEMPT_ID,
  evaluationStatus: 'PROCESSING',
  message: 'Your exam is being evaluated. Please check again later.',
};

const PUBLISHED: PublishedResult = {
  attemptId: ATTEMPT_ID,
  evaluationStatus: 'COMPLETED',
  result: 'PASS',
  qualificationStatus: 'QUALIFIED',
  score: 52.5,
  maximumMarks: 70,
  percentage: 75,
  percentile: 91.4,
  rank: { overall: 125, category: 20, school: 4 },
  totals: { overall: 1250, category: 180, school: 35 },
  nextLevel: 'LEVEL_2',
  sections: [
    {
      sectionId: 'section-1',
      name: 'Arithmetic',
      score: 5.5,
      maximumMarks: 10,
      percentage: 55,
      correct: 3,
      incorrect: 1,
      unanswered: 1,
    },
    {
      sectionId: 'section-2',
      name: 'Logic',
      score: 8,
      maximumMarks: 10,
      percentage: 80,
      correct: 4,
      incorrect: 1,
      unanswered: 0,
    },
  ],
  evaluationVersion: 1,
  publishedAt: '2026-12-20T10:00:00.000Z',
};

let resultSpy: MockInstance<typeof examEvaluationService.fetchResult>;

async function open() {
  await act(() => router.navigate(URL));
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
      displayName: 'Kavya Rao',
      roles: ['STUDENT'],
      permissions: ['exams:read', 'attempts:take'],
      dashboard: 'STUDENT',
    }),
  );
  resultSpy = vi.spyOn(examEvaluationService, 'fetchResult');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('student result page', () => {
  it('shows the score, outcome, qualification, percentile, ranks and sections once published', async () => {
    resultSpy.mockResolvedValue(PUBLISHED);
    await open();
    expect(
      await screen.findByRole('heading', { name: 'Your result', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('52.5 / 70')).toBeInTheDocument();
    expect(screen.getByText('75% of the marks')).toBeInTheDocument();
    expect(screen.getByText('Pass')).toBeInTheDocument();
    expect(screen.getByText(/Qualified/)).toHaveTextContent('for Level 2');
    expect(screen.getByText('91.4')).toBeInTheDocument();

    const ranks = within(screen.getByRole('region', { name: 'Ranks' }));
    expect(ranks.getByText('Overall rank').parentElement).toHaveTextContent('#125 of 1250');
    expect(ranks.getByText('Category rank').parentElement).toHaveTextContent('#20 of 180');
    expect(ranks.getByText('School rank').parentElement).toHaveTextContent('#4 of 35');

    const table = within(screen.getByRole('region', { name: 'Section-wise performance' }));
    const arithmetic = table.getByRole('row', { name: /Arithmetic/ });
    expect(arithmetic).toHaveTextContent('5.5 / 10');
    expect(arithmetic).toHaveTextContent('55%');
    expect(table.getByRole('row', { name: /Logic/ })).toHaveTextContent('8 / 10');
    // No answers or per-question detail on this page.
    expect(screen.queryByText(/correct answer/i)).not.toBeInTheDocument();
    expect(resultSpy).toHaveBeenCalledTimes(1);
  });

  it('shows a failed result as a result, with no qualification or next level', async () => {
    resultSpy.mockResolvedValue({
      ...PUBLISHED,
      result: 'FAIL',
      qualificationStatus: 'NOT_QUALIFIED',
      nextLevel: null,
      percentile: null,
      rank: { overall: null, category: null, school: null },
      totals: { overall: null, category: null, school: null },
    });
    await open();
    expect(await screen.findByText('Fail')).toBeInTheDocument();
    expect(screen.getByText('Not qualified')).toBeInTheDocument();
    expect(screen.getByText('Not available')).toBeInTheDocument();
    expect(screen.getAllByText('Not ranked')).toHaveLength(3);
  });

  it('waits without showing a score while the evaluation is processing, and refreshes on request', async () => {
    const user = userEvent.setup();
    resultSpy.mockResolvedValueOnce(PROCESSING).mockResolvedValue(PUBLISHED);
    await open();
    expect(await screen.findByText(PROCESSING.message)).toBeInTheDocument();
    expect(screen.getByText(/checks again every 30 seconds/)).toBeInTheDocument();
    expect(screen.queryByText(/\/ 70/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('heading', { name: 'Your result' })).toBeInTheDocument();
    expect(resultSpy).toHaveBeenCalledTimes(2);
  });

  it('asks again every 30 seconds while pending, and stops once the result is published', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    resultSpy
      .mockResolvedValueOnce({ ...PROCESSING, evaluationStatus: 'PENDING' })
      .mockResolvedValueOnce(PROCESSING)
      .mockResolvedValue(PUBLISHED);
    await open();
    expect(await screen.findByText(PROCESSING.message)).toBeInTheDocument();
    expect(resultSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => {
      expect(resultSpy).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(await screen.findByRole('heading', { name: 'Your result' })).toBeInTheDocument();
    expect(resultSpy).toHaveBeenCalledTimes(3);

    // Published: the poll has stopped.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(resultSpy).toHaveBeenCalledTimes(3);
  });

  it('reassures the student on a technical failure, never shows a fail, and stops polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    resultSpy.mockResolvedValue({
      attemptId: ATTEMPT_ID,
      evaluationStatus: 'FAILED',
      message:
        'We could not complete the evaluation of your exam yet. Our team has been notified; you do not need to do anything.',
    });
    await open();
    expect(await screen.findByText('We are looking into it')).toBeInTheDocument();
    expect(screen.getByText(/you do not need to do anything/)).toBeInTheDocument();
    expect(screen.queryByText('Fail')).not.toBeInTheDocument();
    expect(screen.queryByText(/checks again every 30 seconds/)).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(resultSpy).toHaveBeenCalledTimes(1);
  });

  it('says the exam is still in progress when the attempt is not finished', async () => {
    resultSpy.mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'ATTEMPT_NOT_ACTIVE' }),
    );
    await open();
    expect(await screen.findByText('This exam is still in progress')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the exam' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_RUNNER_PATHS.attempt(ATTEMPT_ID),
    );
  });

  it('explains a result that does not exist and offers a retry on other failures', async () => {
    resultSpy.mockRejectedValueOnce(new ApiError('notFound', { status: 404 }));
    await open();
    expect(await screen.findByText('Result not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('offers a retry when the result cannot be loaded', async () => {
    const user = userEvent.setup();
    // A lost connection is retried by the query layer first; only then is the error shown.
    resultSpy.mockRejectedValue(new ApiError('network'));
    await open();
    expect(
      await screen.findByText("We couldn't load your result", {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    resultSpy.mockResolvedValue(PUBLISHED);
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('heading', { name: 'Your result' })).toBeInTheDocument();
  });

  it('links to the receipt', async () => {
    resultSpy.mockResolvedValue(PUBLISHED);
    await open();
    expect(await screen.findByRole('link', { name: 'View receipt' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_RUNNER_PATHS.receipt(ATTEMPT_ID),
    );
  });
});
