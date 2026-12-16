import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examIdentityService } from '@/services/student-exam-start/exam-identity-service';
import { studentExamStartService } from '@/services/student-exam-start/student-exam-start-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { notificationDismissed, notificationsSlice } from '@/store/slices/notifications-slice';
import { type SessionUser } from '@/types/auth';

import type * as cameraModule from './identity/camera';
import { CameraError, captureFrame, openCamera } from './identity/camera';
import { STUDENT_EXAM_START_PATHS } from './paths';
import { systemCheckEnvironment } from './system-check/environment';
import {
  eligibility,
  EXAM_ID,
  type FakeEnvironment,
  fakeEnvironment,
  identityVerification,
  instructions,
  minimalInstructions,
  pendingIdentity,
  REQUIREMENTS,
  STARTED,
} from './test-support';

vi.setConfig({ testTimeout: 30_000 });

// The camera is the browser's: the identity tests supply a stream and a captured picture.
vi.mock('./identity/camera', async (original) => ({
  ...(await original<typeof cameraModule>()),
  openCamera: vi.fn(),
  captureFrame: vi.fn(),
}));

const EXAM_URL = STUDENT_EXAM_START_PATHS.detail(EXAM_ID);
const ATTEMPT_URL = STUDENT_EXAM_START_PATHS.attempt(EXAM_ID, STARTED.attemptId);
const DECLARATION_BOX = 'I have read the instructions and accept this declaration';

function signIn(
  permissions = ['exams:read', 'attempts:take'],
  roles: SessionUser['roles'] = ['STUDENT'],
) {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Kavya Rao',
      roles,
      permissions,
      dashboard: roles[0] ?? null,
    }),
  );
}

async function renderAt(url: string, state?: unknown) {
  await act(() => router.navigate(url, state === undefined ? undefined : { state }));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

let current: FakeEnvironment;
let instructionsSpy: MockInstance;
let consentSpy: MockInstance;
let startSpy: MockInstance;
let logSpy: MockInstance;
let identitySpy: MockInstance;

const startButton = () => screen.getByRole('button', { name: /^(Start Exam|Resume exam)$/ });
const checksTable = () => screen.findByRole('table', { name: 'System checks and their results' });
const row = async (check: string) => {
  const table = await checksTable();
  const found = table.querySelector(`[data-check="${check}"]`);
  if (!(found instanceof HTMLElement)) throw new Error(`no row for ${check}`);
  return found;
};
const systemReady = () => screen.findByText('Your system can run the exam.');

beforeEach(() => {
  queryClient.clear();
  signIn();
  current = fakeEnvironment();
  vi.spyOn(systemCheckEnvironment, 'create').mockImplementation(() => current);
  instructionsSpy = vi
    .spyOn(studentExamStartService, 'fetchInstructions')
    .mockResolvedValue(instructions());
  consentSpy = vi.spyOn(studentExamStartService, 'recordConsent').mockResolvedValue({
    consentRecorded: true,
    consentVersion: '1.0',
    recordedAt: '2026-12-10T09:00:00.000Z',
  });
  startSpy = vi.spyOn(studentExamStartService, 'startExam').mockResolvedValue(STARTED);
  identitySpy = vi
    .spyOn(examIdentityService, 'fetchIdentityVerification')
    .mockResolvedValue(identityVerification());
  logSpy = vi.spyOn(studentExamStartService, 'logSystemCheck').mockResolvedValue({
    recorded: true,
    checkSessionId: 'CHECK-X',
    overallStatus: 'PASSED',
    recordedAt: '2026-12-10T09:00:00.000Z',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const toast of notificationsSlice.selectSlice(store.getState()).items) {
    store.dispatch(notificationDismissed(toast.id));
  }
  store.dispatch(sessionCleared());
});

describe('instructions', () => {
  it('shows what the server returned, and the eligibility it embeds, from one request', async () => {
    await renderAt(EXAM_URL);
    await screen.findByRole('heading', { name: 'Level 1 Junior 2027', level: 1 });
    const panel = (await screen.findByRole('heading', { name: 'Exam instructions' })).closest(
      'section',
    ) as HTMLElement;
    expect(within(panel).getByText('45 minutes')).toBeInTheDocument();
    expect(
      within(panel).getByText('Yes: 0.25 marks deducted for each wrong answer'),
    ).toBeInTheDocument();
    expect(within(panel).getByText('40%')).toBeInTheDocument();
    expect(
      within(panel).getByText('You can move between questions and sections in any order.'),
    ).toBeInTheDocument();
    const sections = within(panel).getByRole('table', { name: 'Sections of this exam' });
    expect(within(sections).getByText('Arithmetic')).toBeInTheDocument();
    expect(within(sections).getByText('20 min')).toBeInTheDocument();
    expect(within(panel).getByText('Read each question carefully.')).toBeInTheDocument();
    expect(
      within(panel).getByText('The exam is submitted automatically when the time ends.'),
    ).toBeInTheDocument();
    expect(within(panel).getByText('Your webcam and microphone must stay on.')).toBeInTheDocument();
    const requirements = within(panel).getByRole('list', { name: 'Technical requirements' });
    expect(requirements).toHaveTextContent('Chrome 100+');
    expect(requirements).toHaveTextContent('Camera: Required');
    expect(requirements).toHaveTextContent('Fullscreen: Not required');
    // One request renders the instructions and the eligibility.
    expect(instructionsSpy).toHaveBeenCalledTimes(1);
  });

  it('shows nothing the response did not carry (an exam without a template)', async () => {
    instructionsSpy.mockResolvedValue(minimalInstructions());
    await renderAt(EXAM_URL);
    const panel = (await screen.findByRole('heading', { name: 'Exam instructions' })).closest(
      'section',
    ) as HTMLElement;
    expect(within(panel).queryByRole('heading', { name: 'Sections' })).toBeNull();
    expect(within(panel).queryByText('Passing percentage')).toBeNull();
    expect(within(panel).queryByRole('heading', { name: 'Submission' })).toBeNull();
    expect(within(panel).queryByRole('heading', { name: 'Instructions' })).toBeNull();
    expect(within(panel).queryByText(/Proctoring/)).toBeNull();
    expect(within(panel).queryByText('Questions')).toBeNull();
    expect(within(panel).getByText('Total marks')).toBeInTheDocument();
    expect(within(panel).getByText('No')).toBeInTheDocument(); // negative marking
  });

  it('states the declaration the server sent', async () => {
    await renderAt(EXAM_URL);
    expect(
      await screen.findByText('I have read and understood the exam instructions.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Version 1.0')).toBeInTheDocument();
  });
});

describe('mobile exam access policy', () => {
  const PHONE_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
  const TABLET_UA =
    'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

  afterEach(() => vi.unstubAllGlobals());

  const blocked = () =>
    instructionsSpy.mockResolvedValue(instructions({ mobileExamAllowed: false }));

  it('explains and blocks Start on a phone when the exam does not allow phones', async () => {
    blocked();
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    await renderAt(EXAM_URL);
    await systemReady();
    expect(await screen.findAllByText(/not available on a phone/i)).not.toHaveLength(0);
    expect(startButton()).toBeDisabled();
  });

  it('does not restrict a tablet', async () => {
    blocked();
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(TABLET_UA);
    await renderAt(EXAM_URL);
    await systemReady();
    expect(screen.queryByText(/not available on a phone/i)).not.toBeInTheDocument();
    expect(startButton()).toBeEnabled();
  });

  it('does not restrict a phone when the exam allows phones', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    await renderAt(EXAM_URL);
    await systemReady();
    expect(startButton()).toBeEnabled();
  });
});

describe('system check', () => {
  it('runs against the requirements, shows text statuses and enables Start', async () => {
    await renderAt(EXAM_URL);
    await systemReady();
    const browser = await row('BROWSER');
    expect(browser).toHaveTextContent('Passed');
    expect(browser).toHaveTextContent('Chrome 120 is supported.');
    expect(await row('WEBCAM')).toHaveTextContent('Camera access works.');
    expect(await row('MICROPHONE')).toHaveTextContent('Microphone access works.');
    expect(await row('INTERNET')).toHaveTextContent(/Your connection is good/);
    expect(await row('SCREEN_RESOLUTION')).toHaveTextContent('Passed');
    expect(await row('FULLSCREEN')).toHaveTextContent('Not required');
    expect(startButton()).toBeEnabled();
    // The camera and microphone streams opened for the test were stopped.
    expect(current.tracks.length).toBeGreaterThan(0);
    expect(current.tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true);
  });

  it('keeps Start off while the checks are still running', async () => {
    let release: () => void = () => undefined;
    const slow = fakeEnvironment();
    slow.ping = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    current = slow;
    await renderAt(EXAM_URL);
    expect(await screen.findByText('Checking your system…')).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    expect(screen.getByText('The system check is still running.')).toBeInTheDocument();
    await act(async () => {
      release();
      await Promise.resolve();
    });
  });

  it('blocks Start with its own explanation when a required permission is denied, and retry fixes it', async () => {
    current = fakeEnvironment({ mediaError: { video: 'NotAllowedError' } });
    await renderAt(EXAM_URL);
    await screen.findByText('Your system does not meet every requirement yet.');
    const webcam = await row('WEBCAM');
    expect(webcam).toHaveTextContent('Failed');
    expect(webcam).toHaveTextContent('Camera access was blocked.');
    expect(webcam).toHaveTextContent('Allow camera access for this site in your browser settings');
    expect(startButton()).toBeDisabled();
    expect(screen.getByText('Fix these system checks: Camera.')).toBeInTheDocument();

    current = fakeEnvironment();
    await userEvent.setup().click(within(webcam).getByRole('button', { name: 'Retry camera' }));
    await systemReady();
    expect(startButton()).toBeEnabled();
  });

  it('warns about an optional device without blocking', async () => {
    instructionsSpy.mockResolvedValue(
      instructions({ technicalRequirements: { ...REQUIREMENTS, microphone: 'OPTIONAL' } }),
    );
    current = fakeEnvironment({ mediaError: { audio: 'NotFoundError' } });
    await renderAt(EXAM_URL);
    await screen.findByText('Your system can run the exam, with warnings.');
    expect(await row('MICROPHONE')).toHaveTextContent('Warning');
    expect(startButton()).toBeEnabled();
  });

  it('fails on a browser the server does not support, naming what to do', async () => {
    current = fakeEnvironment({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80.0.0.0 Safari/537.36',
    });
    await renderAt(EXAM_URL);
    const browser = await row('BROWSER');
    await waitFor(() => {
      expect(browser).toHaveTextContent('Chrome 80 is too old.');
    });
    expect(browser).toHaveTextContent('Update Chrome to version 100 or newer.');
    expect(startButton()).toBeDisabled();
  });

  it('asks for a larger window and for a connection, when those fail', async () => {
    current = fakeEnvironment({
      screen: { screenWidth: 1920, screenHeight: 1080, innerWidth: 700, innerHeight: 500 },
      online: false,
    });
    await renderAt(EXAM_URL);
    expect(await row('SCREEN_RESOLUTION')).toHaveTextContent(
      'Enlarge or maximise the browser window',
    );
    await waitFor(async () => {
      expect(await row('INTERNET')).toHaveTextContent('You appear to be offline.');
    });
    expect(await row('INTERNET')).toHaveTextContent('Check your internet connection');
    expect(startButton()).toBeDisabled();
  });

  it('runs every check again with a new session id', async () => {
    await renderAt(EXAM_URL);
    await systemReady();
    await waitFor(() => {
      expect(logSpy).toHaveBeenCalledTimes(1);
    });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Run checks again' }));
    await waitFor(() => {
      expect(logSpy).toHaveBeenCalledTimes(2);
    });
    const ids = logSpy.mock.calls.map(
      (call) => (call[1] as { checkSessionId: string }).checkSessionId,
    );
    expect(ids[0]).toMatch(/^CHECK-[0-9A-F]{12}$/);
    expect(ids[1]).toMatch(/^CHECK-[0-9A-F]{12}$/);
    expect(ids[0]).not.toBe(ids[1]);
    await systemReady();
  });

  it('reports only finished checks, in the shape the server expects', async () => {
    await renderAt(EXAM_URL);
    await waitFor(() => {
      expect(logSpy).toHaveBeenCalledTimes(1);
    });
    const [examId, log] = logSpy.mock.calls[0] as [
      string,
      {
        checkSessionId: string;
        results: { check: string; status: string; details?: object }[];
      },
    ];
    expect(examId).toBe(EXAM_ID);
    expect(log.checkSessionId).toMatch(/^CHECK-/);
    expect(log.results.map((item) => item.check).sort()).toEqual(
      ['BROWSER', 'FULLSCREEN', 'INTERNET', 'MICROPHONE', 'SCREEN_RESOLUTION', 'WEBCAM'].sort(),
    );
    expect(log.results.every((item) => item.status !== 'CHECKING')).toBe(true);
    const browser = log.results.find((item) => item.check === 'BROWSER');
    expect(browser).toMatchObject({
      status: 'PASSED',
      details: { browser: 'Chrome', version: '120' },
    });
    expect(log.results.find((item) => item.check === 'INTERNET')?.details).toMatchObject({
      latencyMs: 50,
    });
    expect(log.results.find((item) => item.check === 'SCREEN_RESOLUTION')?.details).toMatchObject({
      width: 1440,
      height: 900,
    });
  });

  it('only notes a failure to save the report: it never blocks the exam', async () => {
    logSpy.mockRejectedValue(new ApiError('network'));
    await renderAt(EXAM_URL);
    expect(
      await screen.findByText(/We could not save the result of this check/),
    ).toBeInTheDocument();
    await systemReady();
    expect(startButton()).toBeEnabled();
  });

  it('needs a click to test fullscreen when it is required, then leaves fullscreen again', async () => {
    instructionsSpy.mockResolvedValue(
      instructions({ technicalRequirements: { ...REQUIREMENTS, fullscreen: 'REQUIRED' } }),
    );
    await renderAt(EXAM_URL);
    await screen.findByText('Your system does not meet every requirement yet.');
    const fullscreen = await row('FULLSCREEN');
    expect(fullscreen).toHaveTextContent('Fullscreen has not been tested yet.');
    expect(current.fullscreenCalls.request).toBe(0); // never without a click
    expect(startButton()).toBeDisabled();

    await userEvent
      .setup()
      .click(within(fullscreen).getByRole('button', { name: 'Enter fullscreen' }));
    expect(current.fullscreenCalls.request).toBe(1);
    await act(async () => {
      current.emitFullscreenChange(true);
      await Promise.resolve();
    });
    await systemReady();
    expect(await row('FULLSCREEN')).toHaveTextContent('Fullscreen works.');
    expect(current.fullscreenCalls.exit).toBe(1);
    expect(startButton()).toBeEnabled();
  });

  it('does not call fullscreen passed when the browser blocks it', async () => {
    instructionsSpy.mockResolvedValue(
      instructions({ technicalRequirements: { ...REQUIREMENTS, fullscreen: 'REQUIRED' } }),
    );
    current = fakeEnvironment({ fullscreenRequestFails: true });
    await renderAt(EXAM_URL);
    const fullscreen = await row('FULLSCREEN');
    await userEvent
      .setup()
      .click(await within(fullscreen).findByRole('button', { name: 'Enter fullscreen' }));
    await waitFor(async () => {
      expect(await row('FULLSCREEN')).toHaveTextContent('Fullscreen was blocked.');
    });
    expect(startButton()).toBeDisabled();
  });

  it('does not run device checks, or offer a start, for an in-person exam', async () => {
    instructionsSpy.mockResolvedValue(
      instructions({ mode: 'IN_PERSON', eligibility: eligibility({ mode: 'IN_PERSON' }) }),
    );
    const create = systemCheckEnvironment.create as unknown as MockInstance;
    await renderAt(EXAM_URL);
    expect(await screen.findByText('This is an in-person exam')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Start Exam|Resume exam)$/ })).toBeNull();
    expect(screen.queryByRole('table', { name: 'System checks and their results' })).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(current.tracks).toHaveLength(0);
  });
});

describe('declaration', () => {
  const unrecorded = () =>
    instructions({
      eligibility: eligibility(
        {},
        { consent: 'Please review and accept the exam consent before starting.' },
      ),
    });

  it('is recorded only after the server confirms it, then Start becomes available', async () => {
    instructionsSpy.mockResolvedValueOnce(unrecorded()).mockResolvedValue(instructions());
    await renderAt(EXAM_URL);
    await systemReady();
    expect(startButton()).toBeDisabled();
    expect(screen.getByText('Accept and record the declaration.')).toBeInTheDocument();
    const record = screen.getByRole('button', { name: 'Accept and record declaration' });
    expect(record).toBeDisabled(); // the box is not ticked
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: DECLARATION_BOX }));
    expect(record).toBeEnabled();
    expect(consentSpy).not.toHaveBeenCalled(); // ticking alone records nothing
    expect(startButton()).toBeDisabled();

    await user.click(record);
    expect(consentSpy).toHaveBeenCalledWith(EXAM_ID, '1.0');
    expect(await screen.findByText('Declaration recorded')).toBeInTheDocument();
    await waitFor(() => {
      expect(startButton()).toBeEnabled();
    });
    expect(instructionsSpy).toHaveBeenCalledTimes(2);
  });

  it('reloads the instructions when the declaration was updated meanwhile', async () => {
    instructionsSpy.mockResolvedValue(unrecorded());
    consentSpy.mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'CONFLICT',
        fieldErrors: [
          {
            field: 'consentVersion',
            issue: 'The declaration was updated. Reload the page and read it again.',
          },
        ],
      }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: DECLARATION_BOX }));
    await user.click(screen.getByRole('button', { name: 'Accept and record declaration' }));
    expect(await screen.findByText('The declaration was updated')).toBeInTheDocument();
    expect(
      screen.getByText('The declaration was updated. Reload the page and read it again.'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(instructionsSpy).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('Not recorded yet')).toBeInTheDocument();
  });

  it('shows why recording failed and keeps the box ticked', async () => {
    instructionsSpy.mockResolvedValue(unrecorded());
    consentSpy.mockRejectedValue(new ApiError('network'));
    await renderAt(EXAM_URL);
    await systemReady();
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: DECLARATION_BOX }));
    await user.click(screen.getByRole('button', { name: 'Accept and record declaration' }));
    expect(await screen.findByText('Declaration not recorded')).toBeInTheDocument();
    expect(screen.getByText(/Your declaration was not recorded/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: DECLARATION_BOX })).toBeChecked();
  });

  it('cannot be recorded without the permission to take attempts', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read']);
    instructionsSpy.mockResolvedValue(unrecorded());
    await renderAt(EXAM_URL);
    await systemReady();
    expect(screen.getByRole('button', { name: 'Accept and record declaration' })).toBeDisabled();
    expect(startButton()).toBeDisabled();
    expect(screen.getByText('You do not have permission to start exams.')).toBeInTheDocument();
  });
});

describe('eligibility', () => {
  const FAILURES: Record<string, string> = {
    registrationFee: 'Registration fee payment is required before starting this exam.',
    registration: 'You are not registered for this exam.',
    category: 'You are not eligible for this exam category.',
    levelProgression: 'You must qualify Level 1 before starting Level 2.',
    schedule: 'This exam has not started yet. Please start the exam during the scheduled time.',
    previousAttempt:
      'You have already completed this exam and are not eligible for another attempt.',
  };

  it.each(Object.entries(FAILURES))(
    'shows the backend message of a failed %s check and keeps Start off',
    async (key, message) => {
      instructionsSpy.mockResolvedValue(
        instructions({ eligibility: eligibility({}, { [key]: message }) }),
      );
      await renderAt(EXAM_URL);
      await systemReady();
      const list = await screen.findByRole('list', { name: 'Eligibility checks' });
      const item = list.querySelector(`[data-check="${key}"]`);
      expect(item).toHaveTextContent('Not met');
      expect(item).toHaveTextContent(message);
      expect(screen.getByText('You cannot start this exam yet')).toBeInTheDocument();
      const reasons = screen.getByRole('list', { name: 'Reasons you cannot start' });
      expect(within(reasons).getByText(message)).toBeInTheDocument();
      expect(startButton()).toBeDisabled();
    },
  );

  it('labels every check with text, not colour alone', async () => {
    await renderAt(EXAM_URL);
    await systemReady();
    const list = await screen.findByRole('list', { name: 'Eligibility checks' });
    expect(within(list).getAllByText('Passed')).toHaveLength(7);
    for (const label of [
      'Registration fee',
      'Exam registration',
      'Category',
      'Level progression',
      'Schedule',
      'Consent',
      'Previous attempts',
    ]) {
      expect(within(list).getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('You are eligible to start this exam.')).toBeInTheDocument();
  });

  it('shows a check it does not know generically', async () => {
    const extra = eligibility();
    instructionsSpy.mockResolvedValue(
      instructions({
        eligibility: {
          ...extra,
          eligible: false,
          checks: [
            ...extra.checks,
            { key: 'deviceLimit', passed: false, code: 'X', message: 'Too many devices.' },
          ],
        },
      }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    const list = await screen.findByRole('list', { name: 'Eligibility checks' });
    expect(within(list).getByText('Device limit')).toBeInTheDocument();
    expect(within(list).getByText('Too many devices.')).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
  });

  it('keeps Start off when the server says not eligible, even if every shown check passed', async () => {
    instructionsSpy.mockResolvedValue(
      instructions({ eligibility: { ...eligibility(), eligible: false } }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    expect(startButton()).toBeDisabled();
  });

  it('offers to resume a running attempt', async () => {
    instructionsSpy.mockResolvedValue(
      instructions({
        eligibility: eligibility({
          attempt: {
            number: 1,
            used: 0,
            max: 1,
            existing: {
              attemptId: STARTED.attemptId,
              status: 'IN_PROGRESS',
              startedAt: STARTED.startedAt,
              expiresAt: STARTED.expiresAt,
            },
          },
        }),
      }),
    );
    startSpy.mockResolvedValue({ ...STARTED, resumed: true });
    await renderAt(EXAM_URL);
    await systemReady();
    expect(
      screen.getByText('You have an attempt in progress. You can resume it.'),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Resume exam' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ATTEMPT_URL);
    });
  });
});

describe('starting the exam', () => {
  it('starts only after a click, with no double submit, then opens the attempt page', async () => {
    let finish: (value: typeof STARTED) => void = () => undefined;
    startSpy.mockImplementation(
      () =>
        new Promise<typeof STARTED>((resolve) => {
          finish = resolve;
        }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    expect(startSpy).not.toHaveBeenCalled(); // nothing starts by itself
    const user = userEvent.setup();
    await user.click(startButton());
    await user.click(startButton());
    expect(startSpy).toHaveBeenCalledTimes(1);
    // The browser opens nothing and runs no timer until the server answers.
    expect(router.state.location.pathname).toBe(EXAM_URL);

    await act(async () => {
      finish(STARTED);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ATTEMPT_URL);
    });
  });

  it('stays on the page, shows every returned reason and re-reads the eligibility when refused', async () => {
    startSpy.mockRejectedValue(
      new ApiError('forbidden', {
        status: 403,
        code: 'EXAM_NOT_ELIGIBLE',
        fieldErrors: [
          {
            field: 'LEVEL_PROGRESSION',
            issue: 'You must qualify Level 1 before starting Level 2.',
          },
          { field: 'SCHEDULE', issue: 'This exam is not currently within your scheduled slot.' },
        ],
      }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    expect(instructionsSpy).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(startButton());
    const alert = await screen.findByRole('list', {
      name: 'Reasons the exam could not be started',
    });
    expect(
      within(alert).getByText('You must qualify Level 1 before starting Level 2.'),
    ).toBeInTheDocument();
    expect(within(alert).getByText('Level progression:')).toBeInTheDocument();
    expect(
      within(alert).getByText('This exam is not currently within your scheduled slot.'),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(EXAM_URL);
    // What the page shows is re-read from the server after a refusal.
    await waitFor(() => {
      expect(instructionsSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('explains other failures in plain words and lets the student try again', async () => {
    startSpy.mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(STARTED);
    await renderAt(EXAM_URL);
    await systemReady();
    const user = userEvent.setup();
    await user.click(startButton());
    expect(await screen.findByText('The exam could not be started')).toBeInTheDocument();
    expect(screen.getByText(/Nothing was started/)).toBeInTheDocument();
    await user.click(startButton());
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ATTEMPT_URL);
    });
  });
});

describe('loading and errors', () => {
  it('says the exam was not found, without a retry', async () => {
    instructionsSpy.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await renderAt(EXAM_URL);
    expect(await screen.findByText('Exam not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try again|Retry/ })).toBeNull();
  });

  it('offers a retry after a network error', async () => {
    // A client error is not retried automatically, so the failure shows at once.
    instructionsSpy
      .mockRejectedValueOnce(new ApiError('unknown', { status: 400 }))
      .mockResolvedValue(instructions());
    await renderAt(EXAM_URL);
    expect(await screen.findByText("We couldn't check your eligibility")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /Try again|Retry/ }));
    await screen.findByRole('heading', { name: 'Level 1 Junior 2027', level: 1 });
  });

  it('turns away users who are not students', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read'], ['SCHOOL_ADMIN']);
    await renderAt(EXAM_URL);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(instructionsSpy).not.toHaveBeenCalled();
  });
});

describe('identity verification', () => {
  // The loaded panel (its status row), not the loading placeholder with the same title.
  const panel = async () => (await screen.findByText('Status:')).closest('section') as HTMLElement;

  it('keeps Start disabled while the server’s gate blocks, and says why', async () => {
    identitySpy.mockResolvedValue(pendingIdentity());
    await renderAt(EXAM_URL);
    await systemReady();
    const card = await panel();
    expect(within(card).getByText('Pending')).toBeInTheDocument();
    expect(
      within(card).getByText('Take a selfie so we can confirm you are the registered student.'),
    ).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    expect(
      screen.getByText('Take a selfie to verify your identity before you start.'),
    ).toBeInTheDocument();
  });

  it('shows a mismatch as review required without blocking when the policy allows it', async () => {
    identitySpy.mockResolvedValue(
      identityVerification({
        status: 'MISMATCH',
        reason: 'BELOW_THRESHOLD',
        reviewStatus: 'PENDING',
        faceMatchScore: 0.41,
        message:
          'Your selfie did not clearly match your registered photo and has been sent for review. You can still start the exam.',
      }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    const card = await panel();
    expect(within(card).getByText('Mismatch — review required')).toBeInTheDocument();
    expect(within(card).getByText(/41%/)).toBeInTheDocument();
    await waitFor(() => {
      expect(startButton()).toBeEnabled();
    });
  });

  it('never enables Start when the status cannot be loaded', async () => {
    identitySpy.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await renderAt(EXAM_URL);
    await systemReady();
    expect(
      await screen.findByText('We could not load your identity verification'),
    ).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
  });

  it('captures, reviews and sends one selfie, then shows the server’s outcome', async () => {
    identitySpy.mockResolvedValue(pendingIdentity());
    vi.mocked(openCamera).mockResolvedValue({ getTracks: () => [] } as unknown as MediaStream);
    vi.mocked(captureFrame).mockResolvedValue({
      contentType: 'image/jpeg',
      data: 'AAAA',
      previewUrl: 'blob:selfie',
      sizeBytes: 3,
    });
    const verified = identityVerification();
    let finish: (value: typeof verified) => void = () => undefined;
    const submitSpy = vi.spyOn(examIdentityService, 'submitSelfie').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Turn on camera' }));
    await user.click(await screen.findByRole('button', { name: 'Take selfie' }));
    expect(screen.getByRole('img', { name: 'Your selfie, ready to send' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this selfie' }));
    await user.click(screen.getByRole('button', { name: 'Use this selfie' }));
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const [examId, submission] = submitSpy.mock.calls[0] ?? [];
    expect(examId).toBe(EXAM_ID);
    expect(submission).toMatchObject({
      submissionId: expect.stringMatching(/^SELFIE-[A-Za-z0-9_-]+$/) as unknown,
      image: { contentType: 'image/jpeg', data: 'AAAA' },
    });
    // Nothing says "verified" until the server does.
    expect(screen.queryByText('Verified')).not.toBeInTheDocument();
    await act(async () => {
      finish(verified);
      await Promise.resolve();
    });
    expect(await screen.findByText('Verified')).toBeInTheDocument();
    await waitFor(() => {
      expect(startButton()).toBeEnabled();
    });
  });

  it('explains a blocked camera and offers to try again', async () => {
    identitySpy.mockResolvedValue(pendingIdentity());
    vi.mocked(openCamera).mockRejectedValue(new CameraError('DENIED'));
    await renderAt(EXAM_URL);
    await systemReady();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Turn on camera' }));
    expect(await screen.findByText('Camera access was blocked.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try the camera again' })).toBeInTheDocument();
  });

  it('shows a received ID card as evidence, not as a checked document', async () => {
    identitySpy.mockResolvedValue(
      identityVerification({
        policy: { ...identityVerification().policy, idCard: 'REQUIRED' },
        idCard: {
          requirement: 'REQUIRED',
          submitted: true,
          submittedAt: '2026-12-10T09:00:00.000Z',
          documentStatus: 'NOT_VERIFIED',
          canSubmit: true,
        },
      }),
    );
    await renderAt(EXAM_URL);
    const heading = await screen.findByRole('heading', { name: 'ID card (required)' });
    const card = heading.closest('section') as HTMLElement;
    expect(within(card).getByText('Received — not yet checked')).toBeInTheDocument();
    expect(
      within(card).getByText(/Receiving it does not mean your document has been checked/),
    ).toBeInTheDocument();
  });

  it('hides the panel when the exam asks for nothing', async () => {
    identitySpy.mockResolvedValue(
      identityVerification({ required: false, status: 'PENDING', faceMatchScore: null }),
    );
    await renderAt(EXAM_URL);
    await systemReady();
    expect(screen.queryByRole('heading', { name: 'Identity verification' })).toBeNull();
  });
});
