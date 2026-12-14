import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examMonitoringService } from '@/services/student-exam-runner/exam-monitoring-service';
import { examRunnerService } from '@/services/student-exam-runner/exam-runner-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AttemptData,
  type SubmissionReceipt,
  type SubmissionSummary,
  type SubmitResult,
} from '@/types/exam-runner';

import { fullscreenApi } from './browser-fullscreen';
import { STUDENT_EXAM_RUNNER_PATHS } from './paths';
import { resetReloadChecks } from './proctor-monitor';
import { MemoryRecoveryStore, setRecoveryStoreForTests } from './recovery-store';
import {
  attempt,
  ATTEMPT_ID,
  batchResult,
  question,
  section,
  SERVER_NOW,
  standing,
} from './test-support';
import { submitRetry } from './use-exam-controller';
import type * as devicesModule from './webcam/devices';
import { type CameraHandle, DeviceError, openCamera } from './webcam/devices';

vi.mock('./webcam/devices', async (original) => ({
  ...(await original<typeof devicesModule>()),
  openCamera: vi.fn(),
  openMicrophone: vi.fn(),
}));

const MONITORING = {
  enabled: true,
  snapshotIntervalSeconds: 45,
  maxImageWidth: 640,
  imageQuality: 0.7,
  audio: { mode: 'OFF' as const, sustainSeconds: 8 },
};

vi.setConfig({ testTimeout: 30_000 });

const URL = STUDENT_EXAM_RUNNER_PATHS.attempt(ATTEMPT_ID);

const SUBMITTED: SubmitResult = {
  attemptId: ATTEMPT_ID,
  submissionId: 'sub-0001',
  receiptNumber: 'REC-2026-000001',
  submissionType: 'MANUAL',
  status: 'SUBMITTED',
  submittedAt: '2026-12-12T10:20:00.000Z',
  autoSubmitted: false,
  answeredCount: 1,
  unansweredCount: 3,
  markedForReviewCount: 0,
};

const SUMMARY: SubmissionSummary = {
  attemptId: ATTEMPT_ID,
  status: 'IN_PROGRESS',
  totalQuestions: 4,
  answered: 1,
  unanswered: 3,
  markedForReview: 1,
  answeredAndMarked: 1,
  remainingTimeSeconds: 2000,
  serverTime: SERVER_NOW,
  canSubmit: true,
};

const RECEIPT: SubmissionReceipt = {
  receiptNumber: 'REC-2026-000001',
  submissionId: 'sub-0001',
  attemptId: ATTEMPT_ID,
  submissionType: 'MANUAL',
  submittedAt: '2026-12-12T10:20:00.000Z',
  status: 'SUBMITTED',
  studentName: 'Kavya Rao',
  examName: 'Level 1 Junior 2027',
  level: 'LEVEL_1',
  levelName: 'Level 1',
  examCycle: '2027',
  totalQuestions: 4,
  answered: 1,
  unanswered: 3,
  markedForReview: 0,
  resultStatus: 'PENDING_REVIEW',
  generatedAt: '2026-12-12T10:20:01.000Z',
};

let summarySpy: MockInstance<typeof examRunnerService.fetchSubmissionSummary>;
let receiptSpy: MockInstance<typeof examRunnerService.fetchSubmissionReceipt>;
let fetchSpy: MockInstance<typeof examRunnerService.fetchAttempt>;
let saveSpy: MockInstance<typeof examRunnerService.saveAnswer>;
let reviewSpy: MockInstance<typeof examRunnerService.setReview>;
let navigateSpy: MockInstance<typeof examRunnerService.navigate>;
let submitSpy: MockInstance<typeof examRunnerService.submit>;
let proctorSpy: MockInstance<typeof examRunnerService.recordProctorEvent>;
let batchSpy: MockInstance<typeof examRunnerService.recordProctorEvents>;
/** Every event the page sent in batches, in order. */
const sent = () => batchSpy.mock.calls.flatMap((call) => call[1]);
let monitoringSpy: MockInstance<typeof examMonitoringService.fetchConfig>;
let snapshotSpy: MockInstance<typeof examMonitoringService.uploadSnapshot>;
let resumeSpy: MockInstance<typeof examRunnerService.resume>;
let memoryStore: MemoryRecoveryStore;

async function open(data: AttemptData = attempt()) {
  fetchSpy.mockResolvedValue(data);
  await act(() => router.navigate(URL));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findAllByText(data.examName);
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
  fetchSpy = vi.spyOn(examRunnerService, 'fetchAttempt');
  vi.spyOn(examRunnerService, 'fetchStatus').mockImplementation((_id) =>
    Promise.resolve({
      attemptId: ATTEMPT_ID,
      status: 'IN_PROGRESS',
      serverTime: SERVER_NOW,
      remainingTimeSeconds: 2700,
      expiresAt: attempt().expiresAt,
      submittedAt: null,
      autoSubmitted: false,
      paused: null,
      totals: { questions: 4, answered: 0, markedForReview: 0, notVisited: 4 },
    }),
  );
  navigateSpy = vi.spyOn(examRunnerService, 'navigate').mockImplementation((_id, questionId) =>
    Promise.resolve({
      questionId,
      status: 'NOT_ANSWERED',
      currentSectionId: 'section-1',
      sectionChanged: false,
      serverTime: SERVER_NOW,
      remainingTimeSeconds: 2700,
    }),
  );
  saveSpy = vi
    .spyOn(examRunnerService, 'saveAnswer')
    .mockImplementation((_id, questionId, answer) =>
      Promise.resolve({
        questionId,
        status: answer === null ? 'NOT_ANSWERED' : 'ANSWERED',
        markedForReview: false,
        savedAt: SERVER_NOW,
        remainingTimeSeconds: 2000,
        answer,
        serverVersion: 1,
        clientVersion: 1,
      }),
    );
  resumeSpy = vi.spyOn(examRunnerService, 'resume').mockResolvedValue({
    attemptId: ATTEMPT_ID,
    sessionId: 'session-test-1',
    sessionStatus: 'STARTED',
    resumeCount: 0,
    maxResumes: 5,
    resumesRemaining: 5,
    serverTime: SERVER_NOW,
    expiresAt: attempt().expiresAt,
    remainingTimeSeconds: 2700,
    lastSavedAt: null,
  });
  memoryStore = new MemoryRecoveryStore();
  setRecoveryStoreForTests(memoryStore);
  reviewSpy = vi
    .spyOn(examRunnerService, 'setReview')
    .mockImplementation((_id, questionId, marked) =>
      Promise.resolve({
        questionId,
        markedForReview: marked,
        status: marked ? 'MARKED_FOR_REVIEW' : 'NOT_ANSWERED',
      }),
    );
  submitSpy = vi.spyOn(examRunnerService, 'submit').mockResolvedValue(SUBMITTED);
  monitoringSpy = vi
    .spyOn(examMonitoringService, 'fetchConfig')
    .mockResolvedValue({ ...MONITORING, enabled: false });
  snapshotSpy = vi.spyOn(examMonitoringService, 'uploadSnapshot').mockImplementation((_id, s) =>
    Promise.resolve({
      snapshotId: s.snapshotId,
      recorded: true,
      duplicate: false,
      analysisStatus: 'ANALYZED',
      detections: [],
      violationCount: 0,
      attemptStatus: null,
    }),
  );
  proctorSpy = vi.spyOn(examRunnerService, 'recordProctorEvent').mockResolvedValue({
    recorded: true,
    attemptStatus: null,
    duplicate: false,
    standing: null,
    actions: [],
    paused: false,
  });
  batchSpy = vi
    .spyOn(examRunnerService, 'recordProctorEvents')
    .mockImplementation((_id, events) => Promise.resolve(batchResult(events)));
  summarySpy = vi.spyOn(examRunnerService, 'fetchSubmissionSummary').mockResolvedValue(SUMMARY);
  receiptSpy = vi.spyOn(examRunnerService, 'fetchSubmissionReceipt').mockResolvedValue(RECEIPT);
  submitRetry.delayMs = () => 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetReloadChecks();
  store.dispatch(sessionCleared());
});

describe('the exam screen', () => {
  it('renders the sections, the question and the palette from the server data', async () => {
    await open();
    expect(screen.getAllByText('Kavya Rao').length).toBeGreaterThan(0);
    expect(screen.getByRole('timer')).toHaveTextContent(/^\d\d:\d\d:\d\d$/);
    const tabs = screen.getByRole('navigation', { name: 'Exam sections' });
    expect(within(tabs).getAllByRole('button')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Question 1 of 4' })).toBeInTheDocument();
    expect(screen.getByText('What is question 1?')).toBeInTheDocument();
    const palette = screen.getByRole('complementary', { name: 'Question palette' });
    expect(within(palette).getAllByRole('button')).toHaveLength(4);
    expect(within(palette).getByRole('button', { name: 'Question 3, Not visited' })).toBeVisible();
    // The first question is opened, so the server records the visit.
    await waitFor(() => {
      expect(navigateSpy).toHaveBeenCalledWith(ATTEMPT_ID, 'q-1');
    });
    expect(
      await within(palette).findByRole('button', { name: 'Question 1, Not answered' }),
    ).toBeInTheDocument();
  });

  it('saves an answer and updates the palette only from the server response', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(ATTEMPT_ID, 'q-1', { optionId: 'q-1-a' }, 1);
    });
    expect(await screen.findByRole('button', { name: 'Question 1, Answered' })).toBeInTheDocument();
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear Answer' }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenLastCalledWith(ATTEMPT_ID, 'q-1', null, 2);
    });
  });

  it('keeps an answer that could not be sent on the device and sends it again by itself', async () => {
    saveSpy.mockRejectedValueOnce(new ApiError('network'));
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option B1/ }));
    expect(await screen.findByText(/waiting for connection/)).toBeInTheDocument();
    // Still selected locally, not silently lost.
    expect(screen.getByRole('radio', { name: /Option B1/ })).toBeChecked();
    // The queue retries after a short wait, without blocking the student.
    expect(await screen.findByText('Saved', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(saveSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps an answer the server refused as not saved and lets the student retry', async () => {
    saveSpy.mockRejectedValueOnce(
      new ApiError('validation', { status: 400, code: 'INVALID_ANSWER' }),
    );
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option B1/ }));
    expect(await screen.findByText(/Not saved/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Option B1/ })).toBeChecked();
  });

  it('marks and unmarks a question for review', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Mark for Review' }));
    expect(
      await screen.findByRole('button', { name: 'Question 1, Marked for review' }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Unmark for Review' }));
    expect(reviewSpy).toHaveBeenLastCalledWith(ATTEMPT_ID, 'q-1', false);
  });

  it('moves with Next and Previous and with the palette', async () => {
    await open();
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Question 2 of 4' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Question 4,/ }));
    expect(await screen.findByRole('heading', { name: 'Question 4 of 4' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('shows the counts, then submits and leaves a page without marks', async () => {
    const data = attempt({
      totals: { questions: 4, answered: 1, markedForReview: 1, notVisited: 2 },
    });
    data.questions[0] = question(1, 'section-1', {
      status: 'ANSWERED_MARKED_FOR_REVIEW',
      markedForReview: true,
      answer: { optionId: 'q-1-a' },
    });
    await open(data);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    // The counts are the server's (the summary), not the browser's.
    await screen.findByText('Total questions: 4');
    const dialog = screen.getByRole('dialog');
    expect(summarySpy).toHaveBeenCalledWith(ATTEMPT_ID);
    expect(within(dialog).getByText('Answered: 1')).toBeInTheDocument();
    expect(within(dialog).getByText('Unanswered: 3')).toBeInTheDocument();
    expect(within(dialog).getByText('Marked for review: 1')).toBeInTheDocument();
    expect(within(dialog).getByText('Answered and marked for review: 1')).toBeInTheDocument();
    expect(within(dialog).getByText(/Time remaining: \d\d:\d\d:\d\d/)).toBeInTheDocument();
    expect(within(dialog).getByText(/This cannot be undone/)).toBeInTheDocument();
    // Cancelling submits nothing.
    await user.click(within(dialog).getByRole('button', { name: 'Keep working' }));
    expect(submitSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    await user.click(await screen.findByRole('button', { name: 'Submit exam' }));
    expect(
      await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
    expect(submitSpy).toHaveBeenCalledWith(ATTEMPT_ID, 'MANUAL');
    expect(screen.getByText('sub-0001')).toBeInTheDocument();
    expect(screen.getByText('REC-2026-000001')).toBeInTheDocument();
    expect(screen.getByText('Your submission has been recorded successfully.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View receipt' })).toHaveAttribute(
      'href',
      STUDENT_EXAM_RUNNER_PATHS.receipt(ATTEMPT_ID),
    );
    expect(screen.getByText('Results will be published after review.')).toBeInTheDocument();
    expect(screen.queryByText(/marks|score|percent/i)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('keeps the dialog open with a message when the submit fails', async () => {
    submitSpy.mockRejectedValue(new ApiError('network'));
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    await user.click(await screen.findByRole('button', { name: 'Submit exam' }));
    expect(await screen.findByText(/could not submit the exam/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Exam submitted successfully' })).toBeNull();
    // The first try and the automatic retries of this one action, then the student may try again.
    expect(submitSpy).toHaveBeenCalledTimes(submitRetry.retries + 1);
    submitSpy.mockResolvedValue(SUBMITTED);
    await user.click(screen.getByRole('button', { name: 'Submit exam' }));
    expect(
      await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
  });

  it('retries a lost connection by itself and ends with one submission', async () => {
    submitSpy.mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(SUBMITTED);
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    await user.click(await screen.findByRole('button', { name: 'Submit exam' }));
    expect(
      await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
    expect(submitSpy).toHaveBeenCalledTimes(2);
  });

  it('does not submit while an answer has not reached the server, and lets the student retry', async () => {
    saveSpy.mockRejectedValue(new ApiError('network'));
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option B1/ }));
    await screen.findByText(/waiting for connection/);
    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    expect(
      await screen.findByRole('heading', { name: 'Your answers are not saved yet' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/have not reached the server/)).toBeInTheDocument();
    expect(summarySpy).not.toHaveBeenCalled();
    expect(submitSpy).not.toHaveBeenCalled();
    // The connection is back: Retry saves the answer, then shows the server's counts.
    saveSpy.mockImplementation((_id, questionId, answer) =>
      Promise.resolve({
        questionId,
        status: 'ANSWERED',
        markedForReview: false,
        savedAt: SERVER_NOW,
        remainingTimeSeconds: 2000,
        answer,
        serverVersion: 1,
        clientVersion: 1,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Total questions: 4')).toBeInTheDocument();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('shows the confirmation page when the server says the attempt is no longer open', async () => {
    summarySpy.mockResolvedValue({ ...SUMMARY, status: 'SUBMITTED', canSubmit: false });
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    expect(
      await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('shows the submitted state when the server says the time has expired', async () => {
    saveSpy.mockRejectedValue(new ApiError('conflict', { status: 409, code: 'EXAM_TIME_EXPIRED' }));
    receiptSpy.mockResolvedValue({
      ...RECEIPT,
      status: 'AUTO_SUBMITTED',
      submissionType: 'TIMEOUT',
    });
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    expect(
      await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Your exam was automatically submitted because the exam time expired.'),
    ).toBeInTheDocument();
  });

  it('submits automatically (AUTO) when the server clock reaches zero and locks the controls', async () => {
    const data = attempt({ expiresAt: '2026-12-12T09:59:59.000Z' });
    submitSpy.mockResolvedValue({
      ...SUBMITTED,
      status: 'AUTO_SUBMITTED',
      submissionType: 'TIMEOUT',
      autoSubmitted: true,
    });
    await open(data);
    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith(ATTEMPT_ID, 'AUTO');
    });
    expect(
      await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
  });

  it('shows a finished attempt as submitted after a reload', async () => {
    await open(attempt({ status: 'SUBMITTED', questions: [], sections: [] }));
    expect(
      screen.getByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('asks for the attempt again on a reload, so saved answers come back from the server', async () => {
    const data = attempt();
    data.questions[0] = question(1, 'section-1', {
      answer: { optionId: 'q-1-b' },
      status: 'ANSWERED',
    });
    await open(data);
    // It opens at the first question not dealt with; the saved answer is back on question 1.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Question 1, Answered' }));
    expect(await screen.findByRole('radio', { name: /Option B1/ })).toBeChecked();
    expect(fetchSpy).toHaveBeenCalledWith(ATTEMPT_ID, expect.anything());
  });

  it('says so when the attempt does not exist', async () => {
    fetchSpy.mockRejectedValue(
      new ApiError('notFound', { status: 404, code: 'ATTEMPT_NOT_FOUND' }),
    );
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    expect(await screen.findByText('Exam attempt not found')).toBeInTheDocument();
  });
});

describe('sequential navigation', () => {
  const sequential = () => {
    const data = attempt({ navigationMode: 'SEQUENTIAL' });
    data.sections = [section(1, 2), section(2, 2, false), section(3, 2, false)];
    data.questions = [
      question(1, 'section-1'),
      question(2, 'section-1'),
      question(3, 'section-2', { accessible: false, questionText: null, options: [] }),
      question(4, 'section-2', { accessible: false, questionText: null, options: [] }),
      question(5, 'section-3', { accessible: false, questionText: null, options: [] }),
      question(6, 'section-3', { accessible: false, questionText: null, options: [] }),
    ];
    data.totals = { questions: 6, answered: 0, markedForReview: 0, notVisited: 6 };
    return data;
  };

  it('explains a section that cannot be opened yet, without asking the server to skip it', async () => {
    await open(sequential());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Section 3/ }));
    expect(await screen.findByText(/Finish the current section first/)).toBeInTheDocument();
    expect(navigateSpy.mock.calls.filter(([, id]) => id === 'q-5')).toHaveLength(0);
  });

  it('confirms before moving on, then reloads the questions the server opened', async () => {
    await open(sequential());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Section 2/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/cannot return to this section/)).toBeInTheDocument();
    navigateSpy.mockResolvedValueOnce({
      questionId: 'q-3',
      status: 'NOT_ANSWERED',
      currentSectionId: 'section-2',
      sectionChanged: true,
      serverTime: SERVER_NOW,
      remainingTimeSeconds: 2000,
    });
    const reopened = sequential();
    reopened.currentSectionId = 'section-2';
    reopened.sections = [section(1, 2, false), section(2, 2), section(3, 2, false)];
    reopened.questions = [
      question(1, 'section-1', { accessible: false, questionText: null, options: [] }),
      question(2, 'section-1', { accessible: false, questionText: null, options: [] }),
      question(3, 'section-2'),
      question(4, 'section-2'),
      question(5, 'section-3', { accessible: false, questionText: null, options: [] }),
      question(6, 'section-3', { accessible: false, questionText: null, options: [] }),
    ];
    fetchSpy.mockResolvedValue(reopened);
    await user.click(within(dialog).getByRole('button', { name: 'Move on' }));
    expect(await screen.findByRole('heading', { name: 'Question 3 of 6' })).toBeInTheDocument();
    expect(screen.getByText('What is question 3?')).toBeInTheDocument();
    // The section left behind is closed now.
    await user.click(screen.getByRole('button', { name: /^Section 1/ }));
    expect(await screen.findByText(/cannot return to a section/)).toBeInTheDocument();
  });
});

describe('fullscreen', () => {
  const required = () => attempt({ fullscreenRequired: true });
  let active = false;

  beforeEach(() => {
    active = false;
    vi.spyOn(fullscreenApi, 'isSupported').mockReturnValue(true);
    vi.spyOn(fullscreenApi, 'isActive').mockImplementation(() => active);
    vi.spyOn(fullscreenApi, 'enter').mockImplementation(() => {
      active = true;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve(true);
    });
  });

  it('keeps the questions out of reach until fullscreen is entered', async () => {
    await open(required());
    const gate = await screen.findByRole('dialog', { name: 'Fullscreen is required' });
    expect(screen.queryByRole('radio')).toBeNull(); // hidden and inert behind the gate
    await userEvent.setup().click(within(gate).getByRole('button', { name: 'Enter fullscreen' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByText('What is question 1?')).toBeInTheDocument();
    expect(screen.getByText('Fullscreen on')).toBeInTheDocument();
  });

  it('records leaving fullscreen and asks to return', async () => {
    await open(required());
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Enter fullscreen' }));
    await screen.findByText('Fullscreen on');
    act(() => {
      active = false;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(await screen.findByRole('dialog', { name: 'You left fullscreen' })).toBeInTheDocument();
    await waitFor(() => {
      expect(sent()).toContainEqual(expect.objectContaining({ eventType: 'FULLSCREEN_EXIT' }));
    });
  });

  it('shows a clear error and no way in when the browser has no fullscreen', async () => {
    vi.spyOn(fullscreenApi, 'isSupported').mockReturnValue(false);
    await open(required());
    expect(await screen.findByText(/does not support fullscreen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enter fullscreen' })).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull(); // hidden and inert behind the gate
  });

  it('does not gate an exam that does not require fullscreen', async () => {
    await open(attempt());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Fullscreen not required')).toBeInTheDocument();
  });
});

const goOffline = () => {
  act(() => {
    window.dispatchEvent(new Event('offline'));
  });
};
const goOnline = () => {
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
};

describe('recovery: offline answers, resume and sessions', () => {
  it('queues answers while offline, then sends them in one bulk request and logs the outage', async () => {
    const syncSpy = vi.spyOn(examRunnerService, 'syncAnswers').mockImplementation((_id, items) =>
      Promise.resolve({
        synced: items.map((item) => ({
          questionId: item.questionId,
          serverVersion: item.clientVersion,
          clientVersion: item.clientVersion,
          status: 'SYNCED' as const,
          answerStatus: 'ANSWERED' as const,
          savedAt: null,
        })),
        failed: [],
        remainingTimeSeconds: 2000,
        serverTime: SERVER_NOW,
      }),
    );
    await open();
    const user = userEvent.setup();
    goOffline();
    expect(await screen.findByText('Offline')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('radio', { name: /Option B2/ }));
    // Saved on the device, nothing sent, the student keeps working.
    expect(
      await screen.findByText(/Saved on this device, waiting for connection \(2 pending\)/),
    ).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: /Option B2/ })).toBeChecked();
    const stored = await memoryStore.list(ATTEMPT_ID);
    expect(stored.map((item) => [item.questionId, item.syncStatus])).toEqual(
      expect.arrayContaining([
        ['q-1', 'PENDING'],
        ['q-2', 'PENDING'],
      ]),
    );

    goOnline();
    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledTimes(1);
    });
    expect(syncSpy.mock.calls[0]?.[1].map((item) => [item.questionId, item.clientVersion])).toEqual(
      [
        ['q-1', 1],
        ['q-2', 1],
      ],
    );
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    await waitFor(() => {
      const types = proctorSpy.mock.calls.map((call) => call[1].eventType);
      expect(types).toEqual(['NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED']);
    });
    expect(proctorSpy.mock.calls[1]?.[1].metadata).toMatchObject({ pendingAnswers: 2 });
    // The attempt is read again so the palette is the server's.
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('warns before leaving only while an answer is not on the server yet', async () => {
    await open();
    const user = userEvent.setup();
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    goOffline();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    await screen.findByText(/waiting for connection/);
    expect(leave()).toBe(true);
  });

  it('sends an answer a crash left on the device when it is newer than the server', async () => {
    await memoryStore.put({
      attemptId: ATTEMPT_ID,
      questionId: 'q-1',
      answer: { optionId: 'q-1-b' },
      clientVersion: 3,
      serverVersion: null,
      syncStatus: 'PENDING',
      updatedAt: new Date().toISOString(),
    });
    await open();
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(ATTEMPT_ID, 'q-1', { optionId: 'q-1-b' }, 3);
    });
  });

  it('prefers the server when it already holds that version', async () => {
    await memoryStore.put({
      attemptId: ATTEMPT_ID,
      questionId: 'q-1',
      answer: { optionId: 'q-1-b' },
      clientVersion: 3,
      serverVersion: null,
      syncStatus: 'PENDING',
      updatedAt: new Date().toISOString(),
    });
    const data = attempt();
    data.questions[0] = question(1, 'section-1', {
      answer: { optionId: 'q-1-a' },
      status: 'ANSWERED',
      serverVersion: 3,
      clientVersion: 3,
    });
    await open(data);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Previous' }));
    await screen.findByText('What is question 1?');
    expect(saveSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: /Option A1/ })).toBeChecked();
  });

  it('loads the server answer again when a stale answer is refused', async () => {
    saveSpy.mockRejectedValueOnce(
      new ApiError('conflict', {
        status: 409,
        code: 'STALE_ANSWER_VERSION',
        errorBody: { serverVersion: 5, clientVersion: 9, answer: { optionId: 'q-1-b' } },
      }),
    );
    await open();
    const user = userEvent.setup();
    const reads = fetchSpy.mock.calls.length;
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    expect(await screen.findByText(/newer answer was already saved/)).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it('pauses when another window took the exam over and lets the student take it back', async () => {
    saveSpy.mockRejectedValueOnce(
      new ApiError('conflict', { status: 409, code: 'SESSION_REPLACED' }),
    );
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    expect(
      await screen.findByRole('heading', { name: 'This exam is open in another window' }),
    ).toBeInTheDocument();
    // The unsent answer is kept for audit and never sent from this window.
    expect((await memoryStore.list(ATTEMPT_ID))[0]?.syncStatus).toBe('DISCARDED');
    const reads = fetchSpy.mock.calls.length;
    resumeSpy.mockClear();
    await user.click(screen.getByRole('button', { name: 'Use this window' }));
    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { name: 'This exam is open in another window' }),
      ).not.toBeInTheDocument();
    });
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(reads);
    // Saving works again from this window.
    await user.click(screen.getByRole('radio', { name: /Option B1/ }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenLastCalledWith(ATTEMPT_ID, 'q-1', { optionId: 'q-1-b' }, 2);
    });
  });

  it('shows the resume limit with the support contact and does not open the exam', async () => {
    resumeSpy.mockRejectedValue(
      new ApiError('forbidden', {
        status: 403,
        code: 'MAX_RESUMES_EXCEEDED',
        fieldErrors: [{ field: 'supportContact', issue: 'help@example.org' }],
      }),
    );
    fetchSpy.mockResolvedValue(attempt());
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    expect(
      await screen.findByRole('heading', { name: 'You cannot continue this exam here' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/maximum number of times this exam can be resumed/),
    ).toBeInTheDocument();
    expect(screen.getByText('help@example.org')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('offers Try again when the exam is open in another window and resuming there is not allowed', async () => {
    resumeSpy.mockRejectedValueOnce(
      new ApiError('conflict', { status: 409, code: 'SESSION_ACTIVE_ELSEWHERE' }),
    );
    fetchSpy.mockResolvedValue(attempt());
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findAllByText('Level 1 Junior 2027');
    expect(resumeSpy).toHaveBeenCalledTimes(2);
  });

  it('clears the cache on this device after the submit is confirmed', async () => {
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    await waitFor(async () => {
      expect(await memoryStore.list(ATTEMPT_ID)).toHaveLength(1);
    });
    await user.click(screen.getByRole('button', { name: 'Submit Exam' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Submit exam' }));
    await screen.findByRole('heading', { name: 'Exam submitted successfully' });
    await waitFor(async () => {
      expect(await memoryStore.list(ATTEMPT_ID)).toHaveLength(0);
    });
  });

  it('says so when this browser cannot keep answers on the device', async () => {
    await open();
    expect(
      await screen.findByText(/Offline saving is not available in this browser/),
    ).toBeInTheDocument();
  });
});

describe('how an attempt ends', () => {
  it('shows the proctoring message, without any violation detail, when the server forced the submit', async () => {
    batchSpy.mockImplementation((_id, events) =>
      Promise.resolve(batchResult(events, { attemptStatus: 'FORCED_SUBMITTED' })),
    );
    receiptSpy.mockResolvedValue({
      ...RECEIPT,
      status: 'FORCED_SUBMITTED',
      submissionType: 'PROCTOR_FORCED',
    });
    await open(attempt({ proctoringEnabled: true }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(
        await screen.findByRole('heading', { name: 'Exam submitted successfully' }),
      ).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
    }
    expect(
      screen.getByText(
        'Your exam was submitted automatically because the configured proctoring violation threshold was reached.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\d+ violations?|tab switch|fullscreen exit/i)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('shows the forced submission when the status poll reports it', async () => {
    vi.spyOn(examRunnerService, 'fetchStatus').mockResolvedValue({
      attemptId: ATTEMPT_ID,
      status: 'FORCED_SUBMITTED',
      serverTime: SERVER_NOW,
      remainingTimeSeconds: 1500,
      expiresAt: attempt().expiresAt,
      submittedAt: '2026-12-12T10:05:00.000Z',
      autoSubmitted: false,
      paused: null,
      totals: { questions: 4, answered: 0, markedForReview: 0, notVisited: 4 },
    });
    receiptSpy.mockResolvedValue({
      ...RECEIPT,
      status: 'FORCED_SUBMITTED',
      submissionType: 'PROCTOR_FORCED',
    });
    await open();
    expect(
      await screen.findByText(
        /automatically because the configured proctoring violation threshold/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('fills the confirmation page from the receipt when the server finished the attempt', async () => {
    saveSpy.mockRejectedValue(new ApiError('conflict', { status: 409, code: 'EXAM_TIME_EXPIRED' }));
    receiptSpy.mockResolvedValue({
      ...RECEIPT,
      status: 'AUTO_SUBMITTED',
      submissionType: 'TIMEOUT',
      answered: 2,
      unanswered: 2,
      markedForReview: 1,
    });
    await open();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Option A1/ }));
    expect(await screen.findByText('REC-2026-000001')).toBeInTheDocument();
    expect(screen.getByText('sub-0001')).toBeInTheDocument();
    expect(
      screen.getByText('Your exam was automatically submitted because the exam time expired.'),
    ).toBeInTheDocument();
  });

  it('shows a finished attempt with the submission the server recorded after a reload', async () => {
    await open(
      attempt({
        status: 'SUBMITTED',
        questions: [],
        sections: [],
        submission: {
          submissionId: 'sub-0009',
          receiptNumber: 'REC-2026-000009',
          submissionType: 'MANUAL',
          submittedAt: '2026-12-12T10:20:00.000Z',
          answered: 3,
          unanswered: 1,
          markedForReview: 0,
        },
      }),
    );
    expect(
      screen.getByRole('heading', { name: 'Exam submitted successfully' }),
    ).toBeInTheDocument();
    expect(screen.getByText('REC-2026-000009')).toBeInTheDocument();
  });
});

describe('browser activity monitoring', () => {
  const proctored = () =>
    attempt({ proctoringEnabled: true, proctoringPolicy: standing({ maxViolations: 5 }) });
  const sentTypes = () => sent().map((event) => event.eventType);
  const press = (init: KeyboardEventInit, type: 'keydown' | 'keyup' = 'keydown') => {
    const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
    act(() => {
      document.body.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };

  it('blocks a right-click, warns in words and shows the server’s count', async () => {
    batchSpy.mockImplementation((_id, events) =>
      Promise.resolve(batchResult(events, {}, { violationCount: 2, maxViolations: 5 })),
    );
    await open(proctored());
    const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);
    // An alert with an icon, a "Warning" label and text: never colour alone.
    const title = await screen.findByText('Right-click is turned off during the exam.');
    const warning = title.closest('[role="alert"]');
    expect(warning).not.toBeNull();
    expect(warning?.textContent).toMatch(/^Warning/);
    expect(
      await screen.findByText(
        'Violation 2 of 5. At 5 violations your exam is submitted automatically.',
      ),
    ).toBeInTheDocument();
    expect(sent()).toContainEqual(
      expect.objectContaining({
        eventType: 'RIGHT_CLICK',
        eventId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) as unknown,
        // Where the student was: the question on screen and its section.
        questionId: expect.any(String) as unknown,
        sectionId: expect.stringMatching(/^section-/) as unknown,
      }),
    );
    // The browser details go with the batch; the user agent and IP are the server's to read.
    expect(batchSpy.mock.calls[0]?.[2]).toMatchObject({ touch: expect.any(Boolean) as unknown });
    // The warning can be dismissed.
    await userEvent.setup().click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByText('Right-click is turned off during the exam.')).toBeNull();
  });

  it('shows the final warning a proctoring rule triggered', async () => {
    batchSpy.mockImplementation((_id, events) =>
      Promise.resolve(
        batchResult(events, {
          actions: [
            {
              action: 'FINAL_WARNING',
              message: 'Final warning: one more tab switch ends the exam.',
            },
          ],
        }),
      ),
    );
    await open(proctored());
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      );
    });
    expect(
      await screen.findByText('Final warning: one more tab switch ends the exam.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Final warning')).toBeInTheDocument();
  });

  it('pauses the exam when a rule pauses it, then continues when the server says so', async () => {
    batchSpy.mockImplementation((_id, events) =>
      Promise.resolve(
        batchResult(events, {
          actions: [{ action: 'PAUSE', message: 'Paused: a proctor will review your attempt.' }],
          paused: true,
        }),
      ),
    );
    await open(proctored());
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      );
    });
    const dialog = await screen.findByRole('alertdialog', { name: 'Your exam is paused' });
    expect(
      within(dialog).getByText('Paused: a proctor will review your attempt.'),
    ).toBeInTheDocument();
    // The status check finds the exam resumed: the overlay goes away by itself.
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog', { name: 'Your exam is paused' })).toBeNull();
    });
  });

  it('opens an attempt that is already paused behind the pause notice', async () => {
    let release: (value: Awaited<ReturnType<typeof examRunnerService.fetchStatus>>) => void = () =>
      undefined;
    vi.spyOn(examRunnerService, 'fetchStatus').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await open(attempt({ paused: { since: SERVER_NOW, reason: null } }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Your exam is paused' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/A proctor will review it before you can continue/),
    ).toBeInTheDocument();
    act(() => {
      release({
        attemptId: ATTEMPT_ID,
        status: 'IN_PROGRESS',
        serverTime: SERVER_NOW,
        remainingTimeSeconds: 2700,
        expiresAt: attempt().expiresAt,
        submittedAt: null,
        autoSubmitted: false,
        paused: null,
        totals: { questions: 4, answered: 0, markedForReview: 0, notVisited: 4 },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog', { name: 'Your exam is paused' })).toBeNull();
    });
  });

  it('blocks the shortcuts it can and only reports a screenshot key', async () => {
    await open(proctored());
    expect(press({ key: 'p', code: 'KeyP', ctrlKey: true })).toBe(true);
    expect(press({ key: 'F12', code: 'F12' })).toBe(true);
    expect(press({ key: 'PrintScreen', code: 'PrintScreen' }, 'keyup')).toBe(false);
    expect(press({ key: 'a', code: 'KeyA' })).toBe(false);
    await waitFor(() => {
      expect(sent().map((event) => event.metadata?.shortcut ?? event.eventType)).toEqual([
        'PRINT',
        'DEVTOOLS',
        'PRINT_SCREEN',
      ]);
    });
    expect(
      await screen.findByText(
        'A screenshot key was pressed. Screenshots are not allowed during the exam.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps an event while offline and sends it again with the same id', async () => {
    batchSpy
      .mockRejectedValueOnce(new ApiError('network'))
      .mockImplementation((_id, events) => Promise.resolve(batchResult(events)));
    await open(proctored());
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      );
    });
    // Before the server answers, only the policy is described, with no made-up count.
    expect(
      await screen.findByText('At 5 violations your exam is submitted automatically.'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledTimes(1);
    });
    // Kept on the device meanwhile, so a reload would not lose it.
    expect(window.localStorage.getItem(`oes.proctor-outbox.v1.${ATTEMPT_ID}`)).toContain(
      'RIGHT_CLICK',
    );
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledTimes(2);
    });
    expect(batchSpy.mock.calls[1]?.[1][0]?.eventId).toBe(batchSpy.mock.calls[0]?.[1][0]?.eventId);
    await waitFor(() => {
      expect(window.localStorage.getItem(`oes.proctor-outbox.v1.${ATTEMPT_ID}`)).toBeNull();
    });
    expect(
      await screen.findByText(
        'Violation 1 of 5. At 5 violations your exam is submitted automatically.',
      ),
    ).toBeInTheDocument();
  });

  it('reports a reload of the exam page and a second display', async () => {
    window.sessionStorage.setItem(`oes.exam.opened.${ATTEMPT_ID}`, '1');
    Object.defineProperty(window.screen, 'isExtended', { value: true, configurable: true });
    try {
      await open(proctored());
      await waitFor(() => {
        expect(sentTypes()).toEqual(['PAGE_RELOAD', 'MULTIPLE_DISPLAYS']);
      });
      expect(sent()[1]?.metadata).toEqual({ extended: true });
      expect(
        await screen.findByText(
          'A second display was detected. Use a single display for the exam.',
        ),
      ).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(window.screen, 'isExtended');
    }
  });

  it('neither blocks nor reports anything when the exam is not monitored', async () => {
    await open();
    const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(false);
    expect(press({ key: 'p', code: 'KeyP', ctrlKey: true })).toBe(false);
    expect(batchSpy).not.toHaveBeenCalled();
  });

  it('sends the events an earlier page load left behind', async () => {
    const left = {
      eventType: 'TAB_SWITCH',
      eventId: 'pe-left-behind-0001',
      occurredAt: new Date().toISOString(),
    };
    window.localStorage.setItem(`oes.proctor-outbox.v1.${ATTEMPT_ID}`, JSON.stringify([left]));
    await open(proctored());
    await waitFor(() => {
      expect(sent()).toContainEqual(expect.objectContaining({ eventId: left.eventId }));
    });
  });

  it('batches review signals instead of sending each at once', async () => {
    await open(proctored());
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    // A blur is not warned: it waits for the batch window.
    expect(batchSpy).not.toHaveBeenCalled();
    await waitFor(
      () => {
        expect(sentTypes()).toEqual(['WINDOW_BLUR']);
      },
      { timeout: 5_000 },
    );
  }, 10_000);
});

describe('webcam monitoring', () => {
  const camera = (): CameraHandle => ({
    stream: { getTracks: () => [] } as unknown as MediaStream,
    hasFaceDetector: false,
    grab: () => Promise.resolve('AAAA'),
    countFaces: () => Promise.resolve(null),
    onEnded: () => undefined,
    stop: () => undefined,
  });

  it('keeps the exam going when the camera is refused, says so and reports it', async () => {
    monitoringSpy.mockResolvedValue(MONITORING);
    vi.mocked(openCamera).mockRejectedValue(new DeviceError('DENIED'));
    await open(attempt({ proctoringEnabled: true }));
    expect(await screen.findByText('Camera blocked')).toBeInTheDocument();
    expect(screen.getByText('Allow the camera to continue being monitored')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn camera on' })).toBeInTheDocument();
    await waitFor(() => {
      expect(sent()).toContainEqual(
        expect.objectContaining({ eventType: 'CAMERA_DENIED', metadata: { reason: 'DENIED' } }),
      );
    });
    // The questions stay usable.
    expect(screen.getByRole('radio', { name: /Option A1/ })).toBeEnabled();
  });

  it('uploads snapshots in the background and warns about what the server saw', async () => {
    monitoringSpy.mockResolvedValue(MONITORING);
    vi.mocked(openCamera).mockResolvedValue(camera());
    snapshotSpy.mockImplementation((_id, s) =>
      Promise.resolve({
        snapshotId: s.snapshotId,
        recorded: true,
        duplicate: false,
        analysisStatus: 'ANALYZED',
        detections: [{ type: 'MULTIPLE_FACES', confidence: 0.8 }],
        violationCount: 1,
        attemptStatus: null,
      }),
    );
    await open(attempt({ proctoringEnabled: true }));
    expect(
      await screen.findByText('Camera on: snapshots are taken during the exam'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        'More than one face is visible. Only you should be in view of the camera.',
        undefined,
        { timeout: 6_000 },
      ),
    ).toBeInTheDocument();
    expect(snapshotSpy).toHaveBeenCalledWith(
      ATTEMPT_ID,
      expect.objectContaining({ trigger: 'PERIODIC', contentType: 'image/jpeg', data: 'AAAA' }),
    );
    expect(screen.getByText(/Automated checks can be wrong/)).toBeInTheDocument();
  });

  it('takes a snapshot for a violation and links the event to it', async () => {
    monitoringSpy.mockResolvedValue(MONITORING);
    vi.mocked(openCamera).mockResolvedValue(camera());
    await open(attempt({ proctoringEnabled: true }));
    await screen.findByText('Camera on: snapshots are taken during the exam');
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      );
    });
    await waitFor(() => {
      expect(sent()).toContainEqual(expect.objectContaining({ eventType: 'RIGHT_CLICK' }));
    });
    const ref = sent().find((event) => event.eventType === 'RIGHT_CLICK')?.snapshotRef;
    expect(ref).toMatch(/^ws-/);
    await waitFor(() => {
      expect(snapshotSpy).toHaveBeenCalledWith(
        ATTEMPT_ID,
        expect.objectContaining({
          snapshotId: ref,
          trigger: 'VIOLATION',
          triggerEvent: 'RIGHT_CLICK',
        }),
      );
    });
  });

  it('does not open the camera when the exam is not monitored', async () => {
    await open(attempt({ proctoringEnabled: true }));
    await waitFor(() => {
      expect(monitoringSpy).toHaveBeenCalled();
    });
    expect(screen.queryByRole('region', { name: 'Exam monitoring' })).toBeNull();
    expect(openCamera).not.toHaveBeenCalled();
  });
});

describe('the receipt page', () => {
  async function openReceipt() {
    await act(() => router.navigate(STUDENT_EXAM_RUNNER_PATHS.receipt(ATTEMPT_ID)));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
  }

  it('shows the receipt without marks and prints only on request', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await openReceipt();
    expect(await screen.findByRole('heading', { name: 'Submission receipt' })).toBeInTheDocument();
    expect(screen.getByText('REC-2026-000001')).toBeInTheDocument();
    expect(screen.getByText('sub-0001')).toBeInTheDocument();
    expect(screen.getByText('Submitted by you')).toBeInTheDocument();
    expect(screen.getByText('Results will be published after review.')).toBeInTheDocument();
    expect(screen.queryByText(/marks|score|percent|pass|fail/i)).toBeNull();
    expect(print).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Print receipt' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('keeps a forced submission generic', async () => {
    receiptSpy.mockResolvedValue({
      ...RECEIPT,
      status: 'FORCED_SUBMITTED',
      submissionType: 'PROCTOR_FORCED',
    });
    await openReceipt();
    expect(await screen.findByText('Submitted automatically')).toBeInTheDocument();
    expect(screen.queryByText(/proctor|violation/i)).toBeNull();
  });

  it('says the exam is still in progress when there is no receipt yet', async () => {
    receiptSpy.mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'ATTEMPT_NOT_ACTIVE' }),
    );
    await openReceipt();
    expect(await screen.findByText('This exam is still in progress')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the exam' })).toBeInTheDocument();
  });
});
