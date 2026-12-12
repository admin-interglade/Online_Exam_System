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
import { type EvaluationOverview } from '@/types/exam-evaluation';

import { EXAM_EVALUATION_PATHS } from './access';

vi.setConfig({ testTimeout: 30_000 });

const EXAM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const URL = EXAM_EVALUATION_PATHS.evaluation(EXAM_ID);
const QUESTION_ID = '11111111-1111-4111-8111-111111111111';

const READY: EvaluationOverview = {
  examId: EXAM_ID,
  answerKeyVersion: 1,
  submittedAttempts: 1250,
  evaluation: { queued: 0, processing: 0, retrying: 0, failed: 0, completed: 1250 },
  ranking: { status: 'COMPLETED', computedAt: '2026-12-20T09:00:00.000Z', population: 1250 },
  published: { count: 0, publishedAt: null },
  readyToPublish: true,
  blockers: [],
  reEvaluations: [],
  failedJobs: [],
  queue: {
    queued: 0,
    processing: 0,
    retrying: 0,
    failed: 0,
    completed: 1250,
    oldestQueuedAgeSeconds: null,
    avgProcessingMs: 180,
  },
};

const BUSY: EvaluationOverview = {
  ...READY,
  evaluation: { queued: 30, processing: 4, retrying: 1, failed: 0, completed: 1215 },
  ranking: null,
  readyToPublish: false,
  blockers: ['35 attempts are still being evaluated'],
  queue: { ...READY.queue, queued: 30, processing: 4, retrying: 1, oldestQueuedAgeSeconds: 42 },
};

const WITH_FAILURES: EvaluationOverview = {
  ...READY,
  evaluation: { queued: 0, processing: 0, retrying: 0, failed: 2, completed: 1248 },
  readyToPublish: false,
  blockers: ['2 evaluations failed and must be retried'],
  queue: { ...READY.queue, failed: 2 },
  failedJobs: [
    {
      jobId: 'job-1',
      attemptId: 'att-failed-1',
      errorCode: 'EVALUATION_ERROR',
      errorMessage: 'Could not read the answers',
      attempts: 5,
      lastAttemptAt: '2026-12-20T09:30:00.000Z',
    },
  ],
};

let overviewSpy: MockInstance<typeof examEvaluationService.fetchOverview>;
let retrySpy: MockInstance<typeof examEvaluationService.retryFailed>;
let rankingsSpy: MockInstance<typeof examEvaluationService.runRankings>;
let publishSpy: MockInstance<typeof examEvaluationService.publish>;
let reEvaluateSpy: MockInstance<typeof examEvaluationService.reEvaluate>;

function signIn(permissions: string[] = ['results:read', 'results:publish']) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: ['ORGANIZATION_ADMIN'],
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );
}

async function open() {
  await act(() => router.navigate(URL));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByRole('group', { name: 'Evaluation queue' });
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  queryClient.clear();
  signIn();
  overviewSpy = vi.spyOn(examEvaluationService, 'fetchOverview').mockResolvedValue(READY);
  retrySpy = vi.spyOn(examEvaluationService, 'retryFailed').mockResolvedValue();
  rankingsSpy = vi.spyOn(examEvaluationService, 'runRankings').mockResolvedValue();
  publishSpy = vi.spyOn(examEvaluationService, 'publish').mockResolvedValue();
  reEvaluateSpy = vi.spyOn(examEvaluationService, 'reEvaluate').mockResolvedValue({
    reEvaluationId: 're-1',
    examId: EXAM_ID,
    attemptsQueued: 1250,
    answerKeyVersion: 2,
    status: 'QUEUED',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('exam evaluation: status', () => {
  it('shows the queue, its health, the ranking and that the results are ready', async () => {
    await open();
    const queue = within(screen.getByRole('group', { name: 'Evaluation queue' }));
    expect(queue.getByText('Submitted attempts')).toBeInTheDocument();
    expect(queue.getByText('Completed')).toBeInTheDocument();
    // Submitted and completed are both 1250 here.
    expect(queue.getAllByText(/^1,?250$/)).toHaveLength(2);
    expect(screen.getByText('Workers are keeping up')).toBeInTheDocument();
    expect(screen.getByText('Nothing waiting')).toBeInTheDocument();
    expect(screen.getByText('180 ms')).toBeInTheDocument();
    const ranking = within(screen.getByRole('region', { name: 'Ranking' }));
    expect(ranking.getByText('Completed')).toBeInTheDocument();
    expect(ranking.getByText('1250')).toBeInTheDocument();
    expect(screen.getByText('Ready to publish')).toBeInTheDocument();
    expect(button('Publish results')).toBeEnabled();
  });

  it('lists what blocks publication and keeps Publish disabled', async () => {
    overviewSpy.mockResolvedValue(BUSY);
    await open();
    expect(screen.getByText('Not ready to publish')).toBeInTheDocument();
    expect(screen.getByText('35 attempts are still being evaluated')).toBeInTheDocument();
    expect(button('Publish results')).toBeDisabled();
    expect(
      screen.getByText(/35 attempts are still being evaluated\. This page refreshes/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Rankings have not been calculated yet/)).toBeInTheDocument();
  });

  it('never offers Publish when the response says ready but lists a blocker', async () => {
    overviewSpy.mockResolvedValue({ ...READY, readyToPublish: true, blockers: ['A blocker'] });
    await open();
    expect(button('Publish results')).toBeDisabled();
  });

  it('warns when workers are behind', async () => {
    overviewSpy.mockResolvedValue({
      ...BUSY,
      queue: { ...BUSY.queue, oldestQueuedAgeSeconds: 900 },
    });
    await open();
    expect(screen.getByText('Workers are behind')).toBeInTheDocument();
    expect(screen.getByText('15 min')).toBeInTheDocument();
  });

  it('shows failed evaluations without blaming the student', async () => {
    overviewSpy.mockResolvedValue(WITH_FAILURES);
    await open();
    expect(screen.getByText('Some evaluations failed')).toBeInTheDocument();
    const failed = within(screen.getByRole('region', { name: 'Failed evaluations' }));
    expect(failed.getByText('att-failed-1')).toBeInTheDocument();
    expect(failed.getByText('EVALUATION_ERROR')).toBeInTheDocument();
    expect(failed.getByText(/No student is marked as failed/)).toBeInTheDocument();
    expect(button('Retry failed jobs')).toBeEnabled();
  });

  it('lists the recent re-evaluations', async () => {
    overviewSpy.mockResolvedValue({
      ...READY,
      answerKeyVersion: 2,
      reEvaluations: [
        {
          id: 're-1',
          answerKeyVersion: 2,
          status: 'COMPLETED',
          reason: 'Corrected the answer of Q-015',
          scope: 'ALL_ATTEMPTS',
          requestedAt: '2026-12-21T09:00:00.000Z',
          attemptsQueued: 10,
          completedCount: 10,
          failedCount: 0,
        },
      ],
    });
    await open();
    const table = within(screen.getByRole('region', { name: 'Recent re-evaluations' }));
    expect(table.getByText('Corrected the answer of Q-015')).toBeInTheDocument();
    expect(table.getByText('10 of 10')).toBeInTheDocument();
  });

  it('refreshes by itself while work is unfinished, and stops when it is done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    overviewSpy.mockResolvedValueOnce(BUSY).mockResolvedValue(READY);
    await open();
    expect(overviewSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await waitFor(() => {
      expect(screen.getByText('Ready to publish')).toBeInTheDocument();
    });
    expect(overviewSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(overviewSpy).toHaveBeenCalledTimes(2);
  });
});

describe('exam evaluation: loading and access', () => {
  it('explains an exam that does not exist', async () => {
    overviewSpy.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    expect(await screen.findByText('Exam not found')).toBeInTheDocument();
  });

  it('offers a retry when the evaluation cannot be loaded', async () => {
    const user = userEvent.setup();
    overviewSpy.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
    overviewSpy.mockResolvedValue(READY);
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
  });

  it('turns away users who cannot read results', async () => {
    signIn(['exams:read']);
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(overviewSpy).not.toHaveBeenCalled();
  });

  it('is view-only without the permission to publish', async () => {
    signIn(['results:read']);
    await open();
    expect(screen.getByText('View only')).toBeInTheDocument();
    for (const name of ['Publish results', 'Re-evaluate', 'Run ranking', 'Retry failed jobs']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.getByText('Ready to publish')).toBeInTheDocument();
  });
});

describe('exam evaluation: actions', () => {
  it('queues a ranking run and reads the status again', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(button('Run ranking'));
    expect(await screen.findByText('A ranking run was queued.')).toBeInTheDocument();
    expect(rankingsSpy).toHaveBeenCalledWith(EXAM_ID);
    await waitFor(() => {
      expect(overviewSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('retries the failed jobs only when there are some', async () => {
    const user = userEvent.setup();
    overviewSpy.mockResolvedValue(WITH_FAILURES);
    await open();
    await user.click(button('Retry failed jobs'));
    expect(
      await screen.findByText('The failed evaluations were queued again.'),
    ).toBeInTheDocument();
    expect(retrySpy).toHaveBeenCalledTimes(1);
  });

  it('disables Retry failed jobs when nothing failed', async () => {
    await open();
    expect(button('Retry failed jobs')).toBeDisabled();
  });

  it('publishes only after confirmation, and once', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(button('Publish results'));
    const dialog = await screen
      .findByRole('alertdialog', { name: 'Publish the results?' })
      .catch(() => screen.findByRole('dialog', { name: 'Publish the results?' }));
    expect(publishSpy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Publish results' }));
    expect(await screen.findByText('The results were published.')).toBeInTheDocument();
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(publishSpy).toHaveBeenCalledWith(EXAM_ID);
    await waitFor(() => {
      expect(overviewSpy.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('publishes nothing when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(button('Publish results'));
    const dialog = await screen
      .findByRole('alertdialog', { name: 'Publish the results?' })
      .catch(() => screen.findByRole('dialog', { name: 'Publish the results?' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('explains a refused publication with the blockers and reloads the status', async () => {
    const user = userEvent.setup();
    publishSpy.mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'RESULTS_NOT_READY',
        fieldErrors: [{ field: 'blockers', issue: 'Rankings must be recalculated' }],
      }),
    );
    await open();
    await user.click(button('Publish results'));
    const dialog = await screen
      .findByRole('alertdialog', { name: 'Publish the results?' })
      .catch(() => screen.findByRole('dialog', { name: 'Publish the results?' }));
    await user.click(within(dialog).getByRole('button', { name: 'Publish results' }));
    expect(await screen.findByText('The results are not ready to publish')).toBeInTheDocument();
    expect(screen.getByText('Rankings must be recalculated')).toBeInTheDocument();
    expect(screen.getByText(/Nothing was published/)).toBeInTheDocument();
    expect(screen.queryByText('The results were published.')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(overviewSpy.mock.calls.length).toBeGreaterThan(1);
    });
  });
});

describe('exam evaluation: re-evaluation', () => {
  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await user.click(button('Re-evaluate'));
    return screen.findByRole('dialog', { name: 'Re-evaluate this exam' });
  }

  it('prefills the next answer key version and refuses an empty reason', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole('textbox', { name: /New answer key version/ });
    expect(version).toHaveValue('2');
    expect(within(dialog).getByText('The current version is 1.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(await within(dialog).findByText(/at least 5 characters/)).toBeInTheDocument();
    expect(reEvaluateSpy).not.toHaveBeenCalled();

    await user.clear(version);
    await user.type(version, '5');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Corrected Q-015');
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(
      await within(dialog).findByText('The next answer key version is 2.'),
    ).toBeInTheDocument();
    expect(reEvaluateSpy).not.toHaveBeenCalled();
  });

  it('queues a re-evaluation of every attempt and shows how many were queued', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openDialog(user);
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Corrected the answer of Q-015',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(await screen.findByText('1250 attempts queued')).toBeInTheDocument();
    expect(reEvaluateSpy).toHaveBeenCalledTimes(1);
    expect(reEvaluateSpy).toHaveBeenCalledWith(EXAM_ID, {
      answerKeyVersion: 2,
      reason: 'Corrected the answer of Q-015',
      scope: 'ALL_ATTEMPTS',
    });
  });

  it('asks for valid question ids when only affected questions are rescored, and sends them', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Corrected Q-015');
    await user.click(within(dialog).getByRole('radio', { name: /Only attempts that include/ }));

    const ids = within(dialog).getByRole('textbox', { name: /Question ids/ });
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(await within(dialog).findByText(/at least one question id/)).toBeInTheDocument();
    await user.type(ids, 'Q-015');
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(
      await within(dialog).findByText(/"Q-015" is not a valid question id/),
    ).toBeInTheDocument();
    expect(reEvaluateSpy).not.toHaveBeenCalled();

    await user.clear(ids);
    await user.type(ids, QUESTION_ID);
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    await screen.findByText('1250 attempts queued');
    expect(reEvaluateSpy).toHaveBeenCalledWith(EXAM_ID, {
      answerKeyVersion: 2,
      reason: 'Corrected Q-015',
      scope: 'AFFECTED_QUESTIONS',
      questionIds: [QUESTION_ID],
    });
  });

  it('explains a changed answer key version and reloads it', async () => {
    const user = userEvent.setup();
    reEvaluateSpy.mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'ANSWER_KEY_VERSION_CONFLICT' }),
    );
    await open();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Corrected Q-015');
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(
      await within(dialog).findByText('The answer key version has changed'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(overviewSpy.mock.calls.length).toBeGreaterThan(1);
    });
    expect(screen.queryByText(/attempts queued/)).not.toBeInTheDocument();
  });

  it('explains a re-evaluation that is already running', async () => {
    const user = userEvent.setup();
    reEvaluateSpy.mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'RE_EVALUATION_IN_PROGRESS' }),
    );
    await open();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Corrected Q-015');
    await user.click(within(dialog).getByRole('button', { name: 'Queue re-evaluation' }));
    expect(
      await within(dialog).findByText('A re-evaluation is already running'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Nothing was changed/)).toBeInTheDocument();
  });
});
