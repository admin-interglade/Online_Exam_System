import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { LevelInvitationCard } from '@/features/dashboards/student/widgets/LevelInvitationCard';
import { ApiError } from '@/services/api/api-error';
import { levelInvitationService } from '@/services/level-eligibility/level-eligibility-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type ExamEligibility } from '@/types/exam-eligibility';
import { type LevelInvitation } from '@/types/level-eligibility';

import { STUDENT_LEVEL_PATHS } from './access';

vi.setConfig({ testTimeout: 30_000 });

const EXAM_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const passed = (key: string, message: string) => ({ key, passed: true, code: null, message });

const ELIGIBILITY: ExamEligibility = {
  eligible: true,
  examId: EXAM_ID,
  examName: 'Level 2 Advanced Examination',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  mode: 'ONLINE',
  consentVersion: '1.0',
  serverTime: '2026-11-15T08:00:00.000Z',
  attempt: { number: 1, used: 0, max: 1, existing: null },
  checks: [
    passed('registrationFee', 'Registration fee is paid.'),
    passed('registration', 'You are registered for this exam.'),
    passed('examFee', 'No exam fee is due.'),
    passed('levelProgression', 'You are eligible for this exam level.'),
    passed('schedule', 'Exam is currently within the scheduled window.'),
  ],
};

const eligible = (
  exam: Partial<Extract<LevelInvitation, { eligible: true }>['exam']> = {},
  eligibility: ExamEligibility | null = ELIGIBILITY,
): LevelInvitation => ({
  eligible: true,
  status: 'ELIGIBLE',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  eligibilityId: 'el-1',
  qualifiedAt: '2026-10-30T12:00:00.000Z',
  expiresAt: null,
  exam: {
    examId: EXAM_ID,
    level: 'LEVEL_2',
    levelName: 'Level 2',
    name: 'Level 2 Advanced Examination',
    status: 'OPEN',
    startAt: '2026-11-15T09:00:00.000Z',
    endAt: '2026-11-15T12:00:00.000Z',
    durationMinutes: 60,
    mode: 'ONLINE',
    slot: null,
    feeAmount: '0.00',
    feeRequired: false,
    feePaid: true,
    registrationStatus: 'CONFIRMED',
    needsSlot: false,
    ...exam,
  },
  eligibility,
});

let spy: MockInstance<typeof levelInvitationService.fetchInvitation>;

function signIn() {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions: ['exams:read', 'attempts:take'],
      dashboard: 'STUDENT',
    }),
  );
}

async function open() {
  await act(() => router.navigate(STUDENT_LEVEL_PATHS.level2));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  spy = vi.spyOn(levelInvitationService, 'fetchInvitation').mockResolvedValue(eligible());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('Level 2 invitation', () => {
  it('shows the congratulation, the exam, the schedule and every check', async () => {
    await open();
    expect(
      await screen.findByText('Congratulations! You have qualified for Level 2.'),
    ).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(2, expect.anything());
    const exam = within(screen.getByRole('region', { name: 'Exam' }));
    expect(exam.getByText('60 minutes')).toBeInTheDocument();
    expect(exam.getByText('Open now')).toBeInTheDocument();
    const checks = within(screen.getByRole('list', { name: 'Eligibility checks' }));
    for (const message of [
      'Registration fee is paid.',
      'You are registered for this exam.',
      'No exam fee is due.',
      'You are eligible for this exam level.',
      'Exam is currently within the scheduled window.',
    ]) {
      expect(checks.getByText(message)).toBeInTheDocument();
    }
  });

  it('links Start to the existing exam start flow when the checks pass', async () => {
    await open();
    const start = await screen.findByRole('link', { name: 'Start Level 2 exam' });
    expect(start).toHaveAttribute('href', `/app/student/exams/${EXAM_ID}`);
  });

  it('disables Start with the refused check as the reason', async () => {
    spy.mockResolvedValue(
      eligible(
        {},
        {
          ...ELIGIBILITY,
          eligible: false,
          checks: [
            ...ELIGIBILITY.checks.filter((check) => check.key !== 'examFee'),
            {
              key: 'examFee',
              passed: false,
              code: 'EXAM_FEE_UNPAID',
              message: 'The exam fee must be paid before starting this exam.',
            },
          ],
        },
      ),
    );
    await open();
    const button = await screen.findByRole('button', { name: 'Start Level 2 exam' });
    expect(button).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Start Level 2 exam' })).not.toBeInTheDocument();
    expect(screen.getByTestId('start-reason')).toHaveTextContent(
      'The exam fee must be paid before starting this exam.',
    );
    // The hint for the code is shown under the failed check.
    expect(screen.getByText('Pay the exam fee, then come back to start.')).toBeInTheDocument();
  });

  it('shows a payment-required state', async () => {
    spy.mockResolvedValue(eligible({ feeRequired: true, feePaid: false, feeAmount: '250.00' }));
    await open();
    expect(await screen.findByText('Payment required')).toBeInTheDocument();
    expect(screen.getByText('Exam fee: 250.00')).toBeInTheDocument();
  });

  it('points to the exam schedule when a slot must be chosen', async () => {
    spy.mockResolvedValue(eligible({ needsSlot: true }));
    await open();
    const link = await screen.findByRole('link', { name: 'exam schedule' });
    expect(link).toHaveAttribute('href', '/app/student/exam-events');
  });

  it('shows the slot the student was given', async () => {
    spy.mockResolvedValue(
      eligible({
        slot: {
          slotId: 's1',
          startsAt: '2026-11-15T09:00:00.000Z',
          endsAt: '2026-11-15T10:00:00.000Z',
          label: 'Morning batch',
        },
      }),
    );
    await open();
    expect(await screen.findByText(/Morning batch/)).toBeInTheDocument();
  });

  it('counts down to the start while the exam is scheduled, from the server clock', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-11-15T08:00:00.000Z') });
    spy.mockResolvedValue(eligible({ status: 'SCHEDULED' }));
    await open();
    const countdown = await screen.findByTestId('level-countdown');
    // One hour to the start on the server's clock.
    expect(countdown).toHaveTextContent(/^01:00:0\d$/);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByTestId('level-countdown')).toHaveTextContent(/^00:59:[45]\d$/);
  });

  it.each([
    ['LEVEL_1_NOT_QUALIFIED', /You have not qualified for Level 2/],
    ['LEVEL_1_RESULT_PENDING', /result is not published yet/],
    ['NO_EXAM_SCHEDULED', /No Level 2 exam is scheduled yet/],
    ['ELIGIBILITY_EXPIRED', /eligibility has expired/],
  ] as const)('explains %s without a start button', async (reason, title) => {
    spy.mockResolvedValue({ eligible: false, reason, message: null });
    await open();
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Start/ })).not.toBeInTheDocument();
  });

  it('shows an error with Retry when the invitation cannot be loaded', async () => {
    spy.mockRejectedValue(new ApiError('server', {}));
    await open();
    expect(
      await screen.findByText("We couldn't load your Level 2 status", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    spy.mockResolvedValue(eligible());
    await userEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(
      await screen.findByText('Congratulations! You have qualified for Level 2.'),
    ).toBeInTheDocument();
  });
});

describe('dashboard invitation card', () => {
  function renderCard() {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LevelInvitationCard />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('shows the invitation and links to the Level 2 page when eligible', async () => {
    renderCard();
    expect(await screen.findByText('You qualified for Level 2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View your Level 2 invitation/ })).toHaveAttribute(
      'href',
      STUDENT_LEVEL_PATHS.level2,
    );
  });

  it('shows nothing when the student is not eligible', async () => {
    spy.mockResolvedValue({ eligible: false, reason: 'LEVEL_1_NOT_QUALIFIED', message: null });
    const { container } = renderCard();
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the invitation cannot be loaded', async () => {
    spy.mockRejectedValue(new ApiError('server', {}));
    const { container } = renderCard();
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();
  });
});
