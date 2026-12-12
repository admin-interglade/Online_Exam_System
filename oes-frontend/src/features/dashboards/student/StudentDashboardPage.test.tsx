import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { parseStudentDashboard } from '@/services/student-dashboard/student-dashboard-parser';
import { studentDashboardService } from '@/services/student-dashboard/student-dashboard-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type StudentDashboard } from '@/types/student-dashboard';

import {
  competitionAction,
  formatCountdown,
  initials,
  isEnrolledInExam,
  materialLink,
  shouldShowPayNow,
} from './student-dashboard-model';

const EMPTY: StudentDashboard = {
  registration: null,
  payment: null,
  level: null,
  upcomingExam: null,
  practice: null,
  latestResult: null,
  leaderboard: null,
  studyMaterials: [],
  notifications: [],
};

const FULL: StudentDashboard = {
  registration: { status: 'PENDING_PAYMENT' },
  payment: {
    status: 'PENDING',
    amountDue: { amountMinor: 49_900, currency: 'INR' },
    canPay: true,
  },
  level: {
    current: { id: 'l2', name: 'Level 2' },
    qualification: { status: 'PENDING', updatedAt: null },
  },
  upcomingExam: {
    id: 'e1',
    title: 'Winter Olympiad',
    levelName: 'Level 2',
    startsAt: '2026-12-15T04:30:00Z',
    endsAt: '2026-12-15T06:30:00Z',
    durationMinutes: 90,
    timeZone: 'Asia/Kolkata',
    windowStatus: 'NOT_OPEN',
    startsInSeconds: 3 * 86_400 + 2 * 3_600,
    endsInSeconds: null,
    canStart: false,
  },
  practice: { usedToday: 3, dailyLimit: 10, remainingToday: 7 },
  latestResult: {
    id: 'r1',
    title: 'Practice Set 4',
    kind: 'PRACTICE',
    percentage: 82.5,
    outcome: 'PASS',
    status: 'PUBLISHED',
    completedAt: '2026-12-01T10:00:00Z',
  },
  leaderboard: { rank: 12, totalParticipants: 340, scopeLabel: 'Junior category' },
  studyMaterials: [
    {
      id: 'm1',
      title: 'Fractions made easy',
      description: 'Short video lesson',
      category: 'Mathematics',
      materialType: 'VIDEO',
      url: 'https://cdn.example.org/fractions',
    },
    {
      id: 'm2',
      title: 'Suspicious link',
      description: null,
      category: null,
      materialType: 'LINK',
      url: 'javascript:alert(1)',
    },
  ],
  notifications: [
    {
      id: 'n1',
      kind: 'ANNOUNCEMENT',
      title: 'Exam timetable published',
      message: 'See the calendar for your level.',
      createdAt: '2026-12-02T09:00:00Z',
      read: false,
    },
  ],
};

const OPEN_EXAM = {
  ...FULL.upcomingExam,
  windowStatus: 'OPEN',
  startsInSeconds: null,
  endsInSeconds: 3_000,
} as NonNullable<StudentDashboard['upcomingExam']>;

async function renderDashboard() {
  await act(() => router.navigate('/app/student'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

const section = (name: string | RegExp) => screen.getByRole('region', { name });
/** The competition banner: its heading changes with the exam window. */
const findHero = () =>
  screen.findByRole('region', { name: /The Competition|This Round Has Closed/ });

describe('Student dashboard', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Kavya Rao',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view'],
        dashboard: 'STUDENT',
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('loads every widget with one request that carries no student id', async () => {
    const get = vi.spyOn(http, 'get').mockResolvedValue({ data: FULL });
    await renderDashboard();
    expect(
      await screen.findByRole('heading', { name: /Welcome back, Kavya!/ }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Winter Olympiad')).toBeInTheDocument();
    // The session check (/auth/me) also uses http.get; count only dashboard requests.
    const dashboardCalls = get.mock.calls.filter(([url]) => url === '/student/dashboard');
    expect(dashboardCalls).toHaveLength(1);
    expect(JSON.stringify(dashboardCalls[0]?.[1] ?? {})).not.toMatch(/student.?id|u1/i);
  });

  it('shows the fee due, and Enroll opens the competition registration form', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const card = await findHero();
    expect(within(card).getByText('Pending payment')).toBeInTheDocument();
    expect(within(card).getByText(/₹499\.00 due/)).toBeInTheDocument();
    // Enroll leads to the registration form for the upcoming exam, which then leads to payment.
    expect(within(card).getByRole('link', { name: /Enroll for Examination/ })).toHaveAttribute(
      'href',
      '/app/student/competitions/e1/register',
    );
    expect(
      within(card).getByRole('link', { name: /Payment history and receipts/ }),
    ).toHaveAttribute('href', '/app/student/payments');
  });

  it('offers Pay Now, not Enroll, to a student already enrolled with the fee due (M15)', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      upcomingExam: { ...FULL.upcomingExam!, registrationStatus: 'PENDING_PAYMENT' },
    });
    await renderDashboard();
    const card = await findHero();
    expect(within(card).getByRole('link', { name: /Pay Now · ₹499\.00/ })).toHaveAttribute(
      'href',
      '/app/student/payment',
    );
    expect(
      within(card).queryByRole('link', { name: /Enroll for Examination/ }),
    ).not.toBeInTheDocument();
    expect(within(card).getByText(/You are enrolled in this exam/)).toBeInTheDocument();
  });

  it('never shows Pay Now once paid', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      registration: { status: 'ACTIVE' },
      payment: { status: 'PAID', amountDue: null, canPay: false },
    });
    await renderDashboard();
    const card = await findHero();
    expect(within(card).getByText('Active')).toBeInTheDocument();
    expect(within(card).getByText('Paid')).toBeInTheDocument();
    expect(
      within(card).queryByRole('link', { name: /Enroll for Examination/ }),
    ).not.toBeInTheDocument();
  });

  it('counts down to an exam that is not open, without a Start Exam action', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const card = await findHero();
    expect(within(card).getByText('Upcoming')).toBeInTheDocument();
    expect(within(card).getByText(/Opens in 3d 2h 00m/)).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: /Start Exam/ })).not.toBeInTheDocument();
  });

  it('offers Start Exam when the window is open and the student is eligible', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      registration: { status: 'ACTIVE' },
      payment: { status: 'PAID', amountDue: null, canPay: false },
      upcomingExam: { ...OPEN_EXAM, canStart: true },
    });
    await renderDashboard();
    const card = await screen.findByRole('region', { name: /The Competition is Live!/ });
    expect(within(card).getByText('Live now')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Start Exam/ })).toHaveAttribute(
      'href',
      '/app/student/exams/e1',
    );
    expect(within(card).getByText(/closes in 50:00/)).toBeInTheDocument();
    expect(within(card).getByText(/Duration: 90 minutes/)).toBeInTheDocument();
  });

  it('hides Start Exam when the window is open but the student is not eligible', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      upcomingExam: { ...OPEN_EXAM, canStart: false },
    });
    await renderDashboard();
    const card = await findHero();
    expect(within(card).getByText(/not eligible to start/)).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: /Start Exam/ })).not.toBeInTheDocument();
  });

  it('hides Start Exam after the window has closed', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      upcomingExam: { ...OPEN_EXAM, windowStatus: 'CLOSED', canStart: false, endsInSeconds: null },
    });
    await renderDashboard();
    const card = await findHero();
    expect(within(card).getByText('The exam window has closed.')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: /Start Exam/ })).not.toBeInTheDocument();
  });

  it('shows practice usage from the configured limit, the latest result and rank', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const practice = await screen.findByRole('region', { name: "Let's Practice!" });
    expect(within(practice).getByText(/remaining today/)).toHaveTextContent('7 remaining today');
    expect(within(practice).getByText(/3 of 10 used/)).toBeInTheDocument();
    const hero = await findHero();
    expect(within(hero).getByText('82.5%')).toBeInTheDocument();
    expect(hero).toHaveTextContent('#12 of 340');
    expect(hero).toHaveTextContent('Ranked within Junior category.');
  });

  it('links Start Practice to the practice test page', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const practice = await screen.findByRole('region', { name: "Let's Practice!" });
    expect(within(practice).getByRole('link', { name: /Start Practice/ })).toHaveAttribute(
      'href',
      '/app/practice',
    );
    expect(within(practice).queryByText('Practice tests open here soon.')).toBeNull();
  });

  it('hides Start Practice once the daily limit is reached', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      practice: { usedToday: 10, dailyLimit: 10, remainingToday: 0 },
    });
    await renderDashboard();
    const practice = await screen.findByRole('region', { name: "Let's Practice!" });
    expect(within(practice).getByText(/reached today’s limit/)).toBeInTheDocument();
    expect(within(practice).queryByRole('button', { name: /Start Practice/ })).toBeNull();
  });

  it('opens safe study-material links only, and marks unread notifications', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const materials = await screen.findByRole('region', { name: 'Recommended study materials' });
    expect(within(materials).getByRole('link', { name: /Fractions made easy/ })).toHaveAttribute(
      'href',
      'https://cdn.example.org/fractions',
    );
    expect(within(materials).queryByRole('link', { name: /Suspicious link/ })).toBeNull();
    const notices = section('Notifications and announcements');
    expect(within(notices).getByText('Unread')).toBeInTheDocument();
  });

  it('renders empty states when the backend has nothing yet', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(EMPTY);
    await renderDashboard();
    const hero = await findHero();
    expect(within(hero).getByText('Coming soon')).toBeInTheDocument();
    expect(within(hero).queryByRole('link')).toBeNull();
    expect(screen.getByText('No level assigned yet')).toBeInTheDocument();
    expect(screen.getByText(/daily practice allowance appears here/)).toBeInTheDocument();
    expect(screen.getByText('No recommendations yet')).toBeInTheDocument();
    expect(screen.getByText("You're all caught up")).toBeInTheDocument();
  });

  describe('enrolled layout (a CONFIRMED place in the exam)', () => {
    const ENROLLED: StudentDashboard = {
      ...FULL,
      registration: { status: 'ACTIVE' },
      payment: { status: 'PAID', amountDue: null, canPay: false },
      upcomingExam: { ...OPEN_EXAM, canStart: true, registrationStatus: 'CONFIRMED' },
      latestResult: { ...FULL.latestResult!, kind: 'EXAM', id: 'r2', title: 'Round 1' },
    };

    it('offers Start Official Examination and Start Practice while the window is open', async () => {
      vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(ENROLLED);
      await renderDashboard();
      expect(
        await screen.findByText('The competition is live! Keep going and show what you can do!'),
      ).toBeInTheDocument();
      const card = section('Winter Olympiad');
      expect(within(card).getByText('Live now')).toBeInTheDocument();
      expect(
        within(card).getByRole('link', { name: /Start Official Examination/ }),
      ).toHaveAttribute('href', '/app/student/exams/e1');
      expect(within(card).getByRole('link', { name: 'Start Practice' })).toHaveAttribute(
        'href',
        '/app/practice',
      );
      expect(within(card).getByText('Registered')).toBeInTheDocument();
      expect(card).toHaveTextContent('#12 of 340');
      expect(within(card).queryByRole('link', { name: /Enroll|Pay Now/ })).toBeNull();
      // The standard layout's practice section is replaced by the enrolled sections.
      expect(screen.queryByRole('region', { name: "Let's Practice!" })).toBeNull();
    });

    it('shows only the student’s own standing on the leaderboard', async () => {
      vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(ENROLLED);
      await renderDashboard();
      const board = await screen.findByRole('region', { name: 'Leaderboard' });
      expect(board).toHaveTextContent('#12');
      expect(board).toHaveTextContent('Kavya Rao');
      expect(board).toHaveTextContent('Ranked within Junior category');
      expect(board).toHaveTextContent('82.5%');
      expect(within(board).getByText('Level 2')).toBeInTheDocument();
    });

    it('lists the rounds and the topic levels, each leading to practice', async () => {
      vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(ENROLLED);
      await renderDashboard();
      const levels = await screen.findByRole('region', { name: /Your Math Levels/ });
      expect(within(levels).getAllByRole('listitem')).toHaveLength(7);
      expect(
        within(levels).getByRole('link', { name: 'Practise Level 1: Addition' }),
      ).toHaveAttribute('href', '/app/practice');
      const rounds = section(/Your Journey to the Top/);
      expect(within(rounds).getByText('The Ultimate Challenge')).toBeInTheDocument();
    });

    it('waits for the window without Start Official Examination', async () => {
      vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
        ...ENROLLED,
        upcomingExam: { ...FULL.upcomingExam!, registrationStatus: 'CONFIRMED' },
        practice: { usedToday: 10, dailyLimit: 10, remainingToday: 0 },
        leaderboard: null,
      });
      await renderDashboard();
      const card = await screen.findByRole('region', { name: 'Winter Olympiad' });
      expect(within(card).getByText('Upcoming')).toBeInTheDocument();
      expect(within(card).getByText(/Opens in 3d 2h 00m/)).toBeInTheDocument();
      expect(within(card).queryByRole('link', { name: /Start Official Examination/ })).toBeNull();
      expect(within(card).queryByRole('link', { name: 'Start Practice' })).toBeNull();
      expect(within(card).getByText(/reached today’s practice limit/)).toBeInTheDocument();
      expect(
        screen.getByText('Your rank appears here once your first official result is published.'),
      ).toBeInTheDocument();
    });
  });

  it('shows an error with a working retry', async () => {
    queryClient.setDefaultOptions({ queries: { retry: false } });
    const fetch = vi
      .spyOn(studentDashboardService, 'fetchDashboard')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue(FULL);
    const user = userEvent.setup();
    await renderDashboard();
    expect(await screen.findByText("We couldn't load your dashboard")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Winter Olympiad')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    queryClient.setDefaultOptions({ queries: { retry: undefined } });
  });
});

describe('student dashboard model and parser', () => {
  it('keeps only valid sections and never trusts an unknown status', () => {
    const parsed = parseStudentDashboard({
      data: {
        registration: { status: 'ACTIVE', email: 'leak@example.com' },
        payment: { status: 'SOMETHING_ELSE', canPay: true },
        upcomingExam: {
          id: 'e1',
          title: 'Closed exam',
          startsAt: '2026-12-01T04:30:00Z',
          endsAt: '2026-12-01T06:30:00Z',
          windowStatus: 'CLOSED',
          canStart: true,
        },
        practice: { usedToday: 2, dailyLimit: 'ten', remainingToday: 8 },
        notifications: [{ id: 'n1', title: 'x' }],
      },
    });
    expect(parsed.registration).toEqual({ status: 'ACTIVE' });
    expect(parsed.payment).toBeNull();
    expect(parsed.upcomingExam?.canStart).toBe(false); // never startable unless OPEN
    expect(parsed.practice).toBeNull();
    expect(parsed.notifications).toEqual([]);
    expect(() => parseStudentDashboard({ dashboard: {} })).toThrow();
  });

  it('shows Pay Now only for a payable, still-due fee', () => {
    expect(shouldShowPayNow({ status: 'PENDING', amountDue: null, canPay: true })).toBe(true);
    expect(shouldShowPayNow({ status: 'FAILED', amountDue: null, canPay: true })).toBe(true);
    expect(shouldShowPayNow({ status: 'PENDING', amountDue: null, canPay: false })).toBe(false);
    expect(shouldShowPayNow({ status: 'PROCESSING', amountDue: null, canPay: true })).toBe(false);
    expect(shouldShowPayNow({ status: 'NOT_APPLICABLE', amountDue: null, canPay: true })).toBe(
      false,
    );
    expect(shouldShowPayNow(null)).toBe(false);
  });

  it('picks Enroll, Pay Now or nothing from the exam registration and fee status (M15)', () => {
    const exam = FULL.upcomingExam!;
    const due = { status: 'PENDING' as const, amountDue: null, canPay: true };
    const active = { canStart: false, windowActive: true };
    const at = (registrationStatus: typeof exam.registrationStatus) => ({
      ...exam,
      registrationStatus,
    });
    expect(competitionAction(at(null), due, active)).toBe('ENROLL');
    expect(competitionAction(at('CANCELLED'), due, active)).toBe('ENROLL');
    expect(competitionAction(at('PENDING_PAYMENT'), due, active)).toBe('PAY_NOW');
    expect(
      competitionAction(at('PENDING_PAYMENT'), { ...due, status: 'PROCESSING' }, active),
    ).toBeNull();
    expect(competitionAction(at('PENDING_PAYMENT'), { ...due, canPay: false }, active)).toBeNull();
    expect(competitionAction(at('CONFIRMED'), due, active)).toBeNull();
    expect(competitionAction(at('CONFIRMED'), due, { canStart: true, windowActive: true })).toBe(
      'START_EXAM',
    );
    expect(competitionAction(at(null), due, { canStart: false, windowActive: false })).toBeNull();
    // An older backend without the field: fee status alone, as before.
    expect(competitionAction(at(undefined), due, active)).toBe('ENROLL');
    expect(
      competitionAction(at(undefined), { ...due, status: 'PAID', canPay: false }, active),
    ).toBeNull();
    expect(competitionAction(null, due, active)).toBeNull();
  });

  it('reads the exam registration status and drops unknown values', () => {
    const base = {
      id: 'e1',
      title: 'Exam',
      startsAt: '2026-12-01T04:30:00Z',
      endsAt: '2026-12-01T06:30:00Z',
      windowStatus: 'OPEN',
      canStart: false,
    };
    const read = (upcomingExam: object) =>
      parseStudentDashboard({ data: { upcomingExam } }).upcomingExam?.registrationStatus;
    expect(read({ ...base, registrationStatus: 'PENDING_PAYMENT' })).toBe('PENDING_PAYMENT');
    expect(read({ ...base, registrationStatus: 'BOGUS' })).toBeNull();
    expect(read({ ...base, registrationStatus: null })).toBeNull();
    expect(read(base)).toBeUndefined();
  });

  it('switches to the enrolled layout only for a CONFIRMED exam registration', () => {
    const exam = FULL.upcomingExam!;
    expect(isEnrolledInExam({ ...exam, registrationStatus: 'CONFIRMED' })).toBe(true);
    expect(isEnrolledInExam({ ...exam, registrationStatus: 'PENDING_PAYMENT' })).toBe(false);
    expect(isEnrolledInExam({ ...exam, registrationStatus: null })).toBe(false);
    expect(isEnrolledInExam(exam)).toBe(false);
    expect(isEnrolledInExam(null)).toBe(false);
    expect(initials('Aarav  Sharma')).toBe('AS');
    expect(initials('kavya')).toBe('K');
  });

  it('formats countdowns and filters unsafe links', () => {
    expect(formatCountdown(2 * 86_400 + 4 * 3_600 + 5 * 60)).toBe('2d 4h 05m');
    expect(formatCountdown(3 * 3_600 + 7 * 60)).toBe('3h 07m');
    expect(formatCountdown(12 * 60 + 9)).toBe('12:09');
    expect(materialLink('/app/student/materials/1')).toEqual({
      href: '/app/student/materials/1',
      external: false,
    });
    expect(materialLink('http://insecure.example')).toBeNull();
    expect(materialLink('//evil.example')).toBeNull();
    expect(materialLink('data:text/html,hi')).toBeNull();
  });
});
