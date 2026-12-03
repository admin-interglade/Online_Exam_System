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

import { formatCountdown, materialLink, shouldShowPayNow } from './student-dashboard-model';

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

const section = (name: string) => screen.getByRole('region', { name });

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
    expect(await screen.findByRole('heading', { name: 'Student dashboard' })).toBeInTheDocument();
    expect(await screen.findByText('Winter Olympiad')).toBeInTheDocument();
    // The session check (/auth/me) also uses http.get; count only dashboard requests.
    const dashboardCalls = get.mock.calls.filter(([url]) => url === '/student/dashboard');
    expect(dashboardCalls).toHaveLength(1);
    expect(JSON.stringify(dashboardCalls[0]?.[1] ?? {})).not.toMatch(/student.?id|u1/i);
  });

  it('shows payment due with Pay Now, and the backend amount', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const card = await screen.findByRole('region', { name: 'Registration and payment' });
    expect(within(card).getByText('Pending payment')).toBeInTheDocument();
    expect(within(card).getByText('₹499.00')).toBeInTheDocument();
    // Pay Now leads to the registration-fee payment page (OES payments feature).
    expect(within(card).getByRole('link', { name: /Pay Now/ })).toHaveAttribute(
      'href',
      '/app/student/payment',
    );
  });

  it('never shows Pay Now once paid', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      registration: { status: 'ACTIVE' },
      payment: { status: 'PAID', amountDue: null, canPay: false },
    });
    await renderDashboard();
    const card = await screen.findByRole('region', { name: 'Registration and payment' });
    expect(within(card).getByText('Paid')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: /Pay Now/ })).not.toBeInTheDocument();
  });

  it('counts down to an exam that is not open, without a Start Exam action', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const card = await screen.findByRole('region', { name: 'Upcoming exam' });
    expect(within(card).getByText(/Opens in 3d 2h 00m/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Start Exam' })).not.toBeInTheDocument();
    expect(within(card).getByText('90 minutes')).toBeInTheDocument();
  });

  it('offers Start Exam when the window is open and the student is eligible', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      upcomingExam: { ...OPEN_EXAM, canStart: true },
    });
    await renderDashboard();
    const card = await screen.findByRole('region', { name: 'Upcoming exam' });
    expect(within(card).getByRole('button', { name: 'Start Exam' })).toBeInTheDocument();
    expect(within(card).getByText(/closes in 50:00/)).toBeInTheDocument();
  });

  it('hides Start Exam when the window is open but the student is not eligible', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      upcomingExam: { ...OPEN_EXAM, canStart: false },
    });
    await renderDashboard();
    const card = await screen.findByRole('region', { name: 'Upcoming exam' });
    expect(within(card).getByText(/not eligible to start/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Start Exam' })).not.toBeInTheDocument();
  });

  it('hides Start Exam after the window has closed', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue({
      ...FULL,
      upcomingExam: { ...OPEN_EXAM, windowStatus: 'CLOSED', canStart: false, endsInSeconds: null },
    });
    await renderDashboard();
    const card = await screen.findByRole('region', { name: 'Upcoming exam' });
    expect(within(card).getByText('The exam window has closed')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Start Exam' })).not.toBeInTheDocument();
  });

  it('shows practice usage from the configured limit, the latest result and rank', async () => {
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(FULL);
    await renderDashboard();
    const practice = await screen.findByRole('region', { name: 'Practice tests today' });
    expect(within(practice).getByText('7')).toBeInTheDocument();
    expect(within(practice).getByText(/3 of 10 used/)).toBeInTheDocument();
    const result = section('Latest result');
    expect(within(result).getByText('82.5%')).toBeInTheDocument();
    expect(within(result).getByText('#12')).toBeInTheDocument();
    expect(within(result).getByText(/of 340/)).toBeInTheDocument();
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
    expect(await screen.findByText('No upcoming exam')).toBeInTheDocument();
    expect(screen.getByText('No level assigned yet')).toBeInTheDocument();
    expect(screen.getByText('No results yet')).toBeInTheDocument();
    expect(screen.getByText('No recommendations yet')).toBeInTheDocument();
    expect(screen.getByText("You're all caught up")).toBeInTheDocument();
    expect(screen.getByText('Practice usage not available')).toBeInTheDocument();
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
