import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';
import { STUDENT_LEVEL_PATHS } from '@/features/student-level-2/access';
import { ApiError } from '@/services/api/api-error';
import { certificateService } from '@/services/certificates/certificate-service';
import { examEvaluationService } from '@/services/exam-evaluation/exam-evaluation-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type ReattemptEligibility, type StudentResult } from '@/types/exam-evaluation';
import * as download from '@/utils/download';

import { STUDENT_EXAM_RESULT_PATHS, STUDENT_EXAM_RUNNER_PATHS } from './paths';

vi.setConfig({ testTimeout: 30_000 });

const ATTEMPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const URL = STUDENT_EXAM_RUNNER_PATHS.result(ATTEMPT_ID);

const PUBLISHED: StudentResult = {
  attemptId: ATTEMPT_ID,
  exam: {
    examId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name: 'Online Examination',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    examCycle: '2026-27',
  },
  student: { name: 'Kavya Rao', rollNumber: 'OES-2026-0042' },
  result: {
    totalMarks: 350,
    marksObtained: 276,
    percentage: 78.86,
    percentile: 91.42,
    overallRank: 42,
    categoryRank: 12,
    schoolRank: 3,
    totals: { overall: 1200, category: 300, school: 40 },
    outcome: 'PASS',
    status: 'QUALIFIED',
    publishedAt: '2026-11-15T10:00:00Z',
    evaluationVersion: 1,
  },
  sections: [
    {
      sectionId: 'section-1',
      name: 'Mathematical Ability',
      maxMarks: 50,
      marksObtained: 42,
      percentage: 84,
      correctCount: 21,
      incorrectCount: 2,
      unansweredCount: 2,
      averageScore: 31.5,
      topperScore: 50,
      differenceFromAverage: 10.5,
      differenceFromTopper: -8,
    },
    {
      sectionId: 'section-2',
      name: 'Logical Reasoning',
      maxMarks: 50,
      marksObtained: 30,
      percentage: 60,
      correctCount: 15,
      incorrectCount: 5,
      unansweredCount: 0,
      averageScore: 33,
      topperScore: 48,
      differenceFromAverage: -3,
      differenceFromTopper: -18,
    },
  ],
  qualification: {
    status: 'QUALIFIED',
    nextLevel: 'LEVEL_2',
    nextLevelName: 'Level 2',
    nextExamAvailable: true,
    message: 'Congratulations! You have qualified for Level 2.',
    nextSteps: ['Review the Level 2 exam details.', 'Check the exam schedule.'],
    actions: { viewNextLevel: true, improvementPlan: false, registerReattempt: false },
  },
  download: { available: true },
};

const NOT_QUALIFIED: StudentResult = {
  ...PUBLISHED,
  result: { ...PUBLISHED.result, outcome: 'FAIL', status: 'NOT_QUALIFIED' },
  qualification: {
    status: 'NOT_QUALIFIED',
    nextLevel: null,
    nextLevelName: null,
    nextExamAvailable: null,
    message:
      'Keep learning and building your confidence. You can review your performance and prepare for your next attempt.',
    nextSteps: ['Review your section-wise performance below.'],
    actions: { viewNextLevel: false, improvementPlan: true, registerReattempt: true },
  },
};

const notPublished = () => new ApiError('conflict', { status: 409, code: 'RESULT_NOT_PUBLISHED' });

let resultSpy: MockInstance<typeof examEvaluationService.fetchResult>;

async function open(url = URL) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

const heading = () => screen.findByRole('heading', { name: 'My exam result', level: 1 });

beforeEach(() => {
  queryClient.clear();
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Kavya Rao',
      roles: ['STUDENT'],
      permissions: ['exams:read', 'attempts:take', 'results:read'],
      dashboard: 'STUDENT',
    }),
  );
  resultSpy = vi.spyOn(examEvaluationService, 'fetchResult');
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('student result page: published', () => {
  it('shows exam, student, marks against the maximum, percentage, percentile, ranks and date', async () => {
    resultSpy.mockResolvedValue(PUBLISHED);
    await open();
    expect(await heading()).toBeInTheDocument();

    const exam = within(screen.getByLabelText('Exam information'));
    expect(exam.getByText('Kavya Rao')).toBeInTheDocument();
    expect(exam.getByText('OES-2026-0042')).toBeInTheDocument();
    expect(exam.getByText('Level 1')).toBeInTheDocument();
    expect(exam.getByText('2026-27')).toBeInTheDocument();

    const summary = within(screen.getByLabelText('Performance summary'));
    expect(summary.getByText('Marks obtained').parentElement).toHaveTextContent('276/ 350');
    expect(summary.getByText('Percentage').parentElement).toHaveTextContent('78.86%');
    expect(summary.getByText('Percentile').parentElement).toHaveTextContent('91.42');
    expect(summary.getByText('Published on').parentElement).toHaveTextContent('15 November 2026');

    const ranks = within(screen.getByRole('region', { name: 'Ranks' }));
    expect(ranks.getByText('Overall rank').parentElement).toHaveTextContent('#42 of 1200');
    expect(ranks.getByText('Category rank').parentElement).toHaveTextContent('#12 of 300');
    expect(ranks.getByText('School rank').parentElement).toHaveTextContent('#3 of 40');
    expect(resultSpy).toHaveBeenCalledWith(ATTEMPT_ID, expect.anything());
  });

  it('shows each section with the anonymous average, topper score and signed differences', async () => {
    resultSpy.mockResolvedValue(PUBLISHED);
    await open();
    const sections = within(
      await screen.findByRole('region', { name: 'Section-wise performance' }),
    );
    const maths = within(sections.getByRole('listitem', { name: 'Mathematical Ability' }));
    expect(maths.getAllByText('42 / 50').length).toBeGreaterThan(0);
    expect(maths.getByText('84%')).toBeInTheDocument();
    expect(
      maths.getByText('Section average', { selector: 'dt' }).nextElementSibling,
    ).toHaveTextContent('31.5');
    expect(
      maths.getByText('Topper score', { selector: 'dt' }).nextElementSibling,
    ).toHaveTextContent('50');
    expect(maths.getByText('+10.5')).toBeInTheDocument();
    expect(maths.getByText('-8')).toBeInTheDocument();
    // The visual comparison: you, average, topper.
    const bars = within(maths.getByRole('list', { name: 'Mathematical Ability: comparison' }));
    expect(bars.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Your score42',
      'Section average31.5',
      'Topper score50',
    ]);
    const logic = within(sections.getByRole('listitem', { name: 'Logical Reasoning' }));
    expect(logic.getByText('-3')).toBeInTheDocument();
    // No answers and no other student's details anywhere.
    expect(screen.queryByText(/correct answer|topper name|student id/i)).not.toBeInTheDocument();
  });

  it('offers Level 2 details to a qualified student, and no re-attempt', async () => {
    resultSpy.mockResolvedValue(PUBLISHED);
    await open();
    const qualification = within(
      await screen.findByRole('region', { name: 'Qualification status' }),
    );
    expect(qualification.getByText('Qualified for Level 2')).toBeInTheDocument();
    expect(qualification.getByText('Check the exam schedule.')).toBeInTheDocument();
    expect(qualification.getByRole('link', { name: 'View Level 2 details' })).toHaveAttribute(
      'href',
      STUDENT_LEVEL_PATHS.level2,
    );
    expect(qualification.queryByRole('link', { name: /re-attempt/i })).not.toBeInTheDocument();
    expect(qualification.queryByRole('link', { name: /improvement/i })).not.toBeInTheDocument();
  });

  it('supports a non-qualified student with an improvement plan and a re-attempt', async () => {
    resultSpy.mockResolvedValue(NOT_QUALIFIED);
    await open();
    const qualification = within(
      await screen.findByRole('region', { name: 'Qualification status' }),
    );
    expect(qualification.getByText(/Keep learning and building your confidence/)).toBeVisible();
    expect(qualification.getByRole('link', { name: 'View improvement plan' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_RESULT_PATHS.improvementPlan,
    );
    expect(qualification.getByRole('link', { name: 'Register for re-attempt' })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_REATTEMPT,
    );
    expect(qualification.queryByRole('link', { name: /Level 2/ })).not.toBeInTheDocument();
  });

  it.each(['PENDING', 'NOT_ELIGIBLE'] as const)(
    'shows %s as information, without qualification-dependent actions',
    async (status) => {
      resultSpy.mockResolvedValue({
        ...PUBLISHED,
        result: { ...PUBLISHED.result, status },
        qualification: {
          ...PUBLISHED.qualification,
          status,
          message: 'Decided once the rankings are final.',
          nextSteps: [],
          actions: { viewNextLevel: false, improvementPlan: false, registerReattempt: false },
        },
      });
      await open();
      const qualification = within(
        await screen.findByRole('region', { name: 'Qualification status' }),
      );
      expect(qualification.getByText('Decided once the rankings are final.')).toBeVisible();
      expect(qualification.queryAllByRole('link')).toHaveLength(0);
    },
  );

  it('loads the sections from their own endpoint when the result does not include them', async () => {
    resultSpy.mockResolvedValue({ ...PUBLISHED, sections: null });
    const sectionsSpy = vi
      .spyOn(examEvaluationService, 'fetchSections')
      .mockResolvedValue(PUBLISHED.sections ?? []);
    await open();
    expect(
      await screen.findByRole('listitem', { name: 'Mathematical Ability' }),
    ).toBeInTheDocument();
    expect(sectionsSpy).toHaveBeenCalledWith(ATTEMPT_ID, expect.anything());
  });

  it('does not ask for sections separately when they came with the result', async () => {
    resultSpy.mockResolvedValue({ ...PUBLISHED, sections: [] });
    const sectionsSpy = vi.spyOn(examEvaluationService, 'fetchSections');
    await open();
    expect(await screen.findByText('Section analysis is not available')).toBeInTheDocument();
    expect(sectionsSpy).not.toHaveBeenCalled();
  });
});

describe('student result page: scorecard download', () => {
  const LINK = {
    attemptId: ATTEMPT_ID,
    scorecardId: 'SC-2026-0123456789',
    level: 'LEVEL_1',
    downloadUrl: 'https://api.example.test/api/v1/certificates/files/signed-token',
    expiresIn: 300,
  };

  it('asks for a signed link once, ignoring clicks while it runs, and opens it', async () => {
    const user = userEvent.setup();
    resultSpy.mockResolvedValue(PUBLISHED);
    const opened = vi.spyOn(download, 'openDownloadLink').mockImplementation(() => undefined);
    let finish: (value: typeof LINK) => void = () => undefined;
    const scorecardSpy = vi.spyOn(certificateService, 'scorecard').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await open();
    const button = await screen.findByRole('button', { name: 'Download Scorecard' });
    await user.click(button);
    await user.click(button);
    expect(scorecardSpy).toHaveBeenCalledTimes(1);
    expect(scorecardSpy).toHaveBeenCalledWith(ATTEMPT_ID);
    expect(button).toBeDisabled();

    await act(async () => {
      finish(LINK);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(opened).toHaveBeenCalledWith(LINK.downloadUrl);
    });
    expect(screen.getByRole('button', { name: 'Download Scorecard' })).toBeEnabled();
    expect(screen.getByText('Scorecard reference SC-2026-0123456789')).toBeInTheDocument();
  });

  it('asks for a new link on every download', async () => {
    const user = userEvent.setup();
    resultSpy.mockResolvedValue(PUBLISHED);
    vi.spyOn(download, 'openDownloadLink').mockImplementation(() => undefined);
    const scorecardSpy = vi.spyOn(certificateService, 'scorecard').mockResolvedValue(LINK);
    await open();
    const button = await screen.findByRole('button', { name: 'Download Scorecard' });
    await user.click(button);
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await user.click(button);
    await waitFor(() => {
      expect(scorecardSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('says so when the download fails', async () => {
    const user = userEvent.setup();
    resultSpy.mockResolvedValue(PUBLISHED);
    vi.spyOn(certificateService, 'scorecard').mockRejectedValue(new ApiError('network'));
    await open();
    await user.click(await screen.findByRole('button', { name: 'Download Scorecard' }));
    expect(await screen.findByText('Download failed')).toBeInTheDocument();
    expect(screen.getByText(/Check your connection/)).toBeInTheDocument();
  });

  it('hides the action when downloads are not available', async () => {
    resultSpy.mockResolvedValue({ ...PUBLISHED, download: { available: false } });
    await open();
    expect(await heading()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download Scorecard' })).not.toBeInTheDocument();
  });
});

describe('student result page: not published and errors', () => {
  it('shows only "not published yet" with Back to Dashboard, and checks again on request', async () => {
    const user = userEvent.setup();
    resultSpy.mockRejectedValueOnce(notPublished()).mockResolvedValue(PUBLISHED);
    await open();
    expect(
      await screen.findByRole('heading', { name: 'Your result has not been published yet.' }),
    ).toBeInTheDocument();
    for (const hidden of [/\/ 350/, /percentile/i, /rank/i, /qualif/i, /section/i]) {
      expect(screen.queryByText(hidden)).not.toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'Back to Dashboard' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_RESULT_PATHS.dashboard,
    );
    // Not published is final for now: the query does not retry it by itself.
    expect(resultSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await heading()).toBeInTheDocument();
    expect(resultSpy).toHaveBeenCalledTimes(2);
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

  it.each([
    [new ApiError('notFound', { status: 404 }), 'Result not found'],
    [new ApiError('validation', { status: 400 }), 'Result not found'],
    [new ApiError('forbidden', { status: 403 }), 'You cannot open this result'],
  ])('explains %s without a retry', async (error, title) => {
    resultSpy.mockRejectedValue(error);
    await open();
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again|retry/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/\/ 350/)).not.toBeInTheDocument();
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
    expect(await heading()).toBeInTheDocument();
  });

  it('links to the receipt from a published result', async () => {
    resultSpy.mockResolvedValue(PUBLISHED);
    await open();
    expect(await screen.findByRole('link', { name: 'View receipt' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_RUNNER_PATHS.receipt(ATTEMPT_ID),
    );
  });
});

describe('Level 1 re-attempt page', () => {
  const ELIGIBLE: ReattemptEligibility = {
    eligible: true,
    reason: null,
    message: 'You can re-attempt this exam after paying the re-attempt fee.',
    exam: {
      examId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      name: 'Online Examination',
      level: 'LEVEL_1',
      levelName: 'Level 1',
      examCycle: '2026-27',
      startsAt: '2026-12-01T03:30:00Z',
      endsAt: '2026-12-31T12:30:00Z',
    },
    attempts: { used: 1, max: 2, remaining: 1 },
    fee: { required: true, amount: 250, currency: 'INR', paid: false },
  };

  it('shows the eligible cycle, attempts left and fee, then continues to the exam page', async () => {
    vi.spyOn(examEvaluationService, 'fetchReattemptEligibility').mockResolvedValue(ELIGIBLE);
    await open(STUDENT_EXAM_RESULT_PATHS.level1Reattempt);
    expect(
      await screen.findByRole('heading', { name: 'Register for re-attempt' }),
    ).toBeInTheDocument();
    const details = within(screen.getByLabelText('Re-attempt details'));
    expect(details.getByText('Exam cycle').parentElement).toHaveTextContent('2026-27');
    expect(details.getByText('Attempts left').parentElement).toHaveTextContent('1 (1 of 2 used)');
    expect(details.getByText('Re-attempt fee').parentElement).toHaveTextContent('250');
    expect(screen.getByRole('link', { name: 'Continue to payment' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_START_PATHS.detail(ELIGIBLE.exam?.examId ?? ''),
    );
  });

  it('shows why not, without a way to continue', async () => {
    vi.spyOn(examEvaluationService, 'fetchReattemptEligibility').mockResolvedValue({
      ...ELIGIBLE,
      eligible: false,
      reason: 'NO_ATTEMPTS_LEFT',
      message: 'You have used all the attempts allowed for this exam.',
      attempts: { used: 2, max: 2, remaining: 0 },
    });
    await open(STUDENT_EXAM_RESULT_PATHS.level1Reattempt);
    expect(await screen.findByText(/used all the attempts/)).toBeInTheDocument();
    expect(screen.getByText('Not available')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Continue/ })).not.toBeInTheDocument();
  });
});
