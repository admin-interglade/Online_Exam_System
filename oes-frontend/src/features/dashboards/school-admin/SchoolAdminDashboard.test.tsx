import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { schoolAdminDashboardService } from '@/services/school-admin-dashboard/school-admin-dashboard-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import {
  type SchoolDashboardOverview,
  type SchoolPaymentsSummary,
  type SchoolRanking,
  type SchoolWidgetAvailability,
} from '@/types/school-admin-dashboard';

import { SchoolAdminDashboard } from './SchoolAdminDashboard';

const AT = '2026-12-04T06:00:00.000Z';
const TZ = 'Asia/Kolkata';
const LEVEL = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '22222222-2222-4222-8222-222222222222';
const EXAM = '33333333-3333-4333-8333-333333333333';
const PERIOD = { from: '2025-12-05', to: '2026-12-04' };
const on = (filters: SchoolWidgetAvailability['filters']): SchoolWidgetAvailability => ({
  available: true,
  reason: null,
  filters,
});

const OVERVIEW: SchoolDashboardOverview = {
  generatedAt: AT,
  school: { id: 'school-1', code: 'GHS-01', name: 'Green Hill School', city: 'Pune' },
  timeZone: TZ,
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  widgets: {
    students: on(['grade', 'categoryId']),
    payments: on(['period', 'grade', 'categoryId']),
    exams: on(['categoryId', 'examLevelId']),
    performance: on(['period', 'grade', 'categoryId', 'examLevelId', 'examId']),
    topPerformers: on(['period', 'grade', 'categoryId', 'examLevelId', 'examId']),
    ranking: on(['period', 'categoryId', 'examLevelId', 'examId']),
    bulkUploads: { available: false, reason: 'NOT_IMPLEMENTED', filters: [] },
  },
  filterOptions: {
    grades: [9, 10],
    categories: [{ id: CATEGORY, name: 'Juniors', isActive: true }],
    examLevels: [{ id: LEVEL, name: 'Level 1', isActive: true, sequence: 1 }],
    exams: [
      {
        id: EXAM,
        code: 'MOCK-1',
        title: 'Mock Exam 1',
        examLevelId: LEVEL,
        categoryId: CATEGORY,
        startsAt: AT,
      },
    ],
  },
};

const PAYMENTS: SchoolPaymentsSummary = {
  generatedAt: AT,
  timeZone: TZ,
  range: PERIOD,
  total: 230,
  byStatus: [{ status: 'SUCCEEDED', group: 'PAID', count: 200, amounts: [] }],
  byGroup: [
    { group: 'PAID', statuses: ['SUCCEEDED'], count: 200, amounts: [] },
    { group: 'PENDING', statuses: ['PENDING'], count: 30, amounts: [] },
  ],
};

const RANKING: SchoolRanking = {
  generatedAt: AT,
  timeZone: TZ,
  range: PERIOD,
  criteria: {
    metric: 'AVERAGE_BEST_PERCENTAGE',
    description: 'Mean of best percentages.',
    minimumResults: 5,
    tieRule: 'SHARED_RANK',
  },
  school: { status: 'RANKED', rank: 5, averagePercentage: 71, results: 40, passRate: 80 },
  rankedSchools: 40,
  participatingSchools: 42,
  organizationAveragePercentage: 64.2,
};

const counts = {
  registered: 10,
  attended: 9,
  attendanceRate: 90,
  resultsPublished: 8,
  passed: 6,
  passRate: 75,
};

type Spy<K extends keyof typeof schoolAdminDashboardService> = MockInstance<
  (typeof schoolAdminDashboardService)[K]
>;

function mockWidgets() {
  return {
    students: vi.spyOn(schoolAdminDashboardService, 'fetchStudents').mockResolvedValue({
      generatedAt: AT,
      total: 250,
      byAccountStatus: [{ status: 'ACTIVE', count: 250 }],
      byGrade: [
        { grade: 9, count: 100 },
        { grade: 10, count: 150 },
      ],
      byCategory: [
        { categoryId: CATEGORY, code: 'JR', name: 'Juniors', isActive: true, count: 250 },
      ],
      pendingCategoryReview: 0,
    }),
    exams: vi.spyOn(schoolAdminDashboardService, 'fetchExams').mockResolvedValue({
      generatedAt: AT,
      upcoming: {
        total: 1,
        items: [
          {
            examId: EXAM,
            code: 'MOCK-1',
            title: 'Mock Exam 1',
            status: 'SCHEDULED',
            phase: 'UPCOMING',
            startsAt: '2026-12-10T04:30:00.000Z',
            endsAt: '2026-12-10T06:30:00.000Z',
            examLevelId: LEVEL,
            levelName: 'Level 1',
            categoryId: CATEGORY,
            categoryName: 'Juniors',
            expectedParticipants: 150,
            pendingPayment: 4,
            eligibleStudents: 180,
          },
        ],
      },
      completed: { total: 0, items: [] },
    }),
    performance: vi.spyOn(schoolAdminDashboardService, 'fetchPerformance').mockResolvedValue({
      generatedAt: AT,
      timeZone: TZ,
      range: PERIOD,
      totals: { exams: 1, ...counts },
      byExam: [
        {
          examId: EXAM,
          code: 'MOCK-1',
          title: 'Mock Exam 1',
          startsAt: AT,
          examLevelId: LEVEL,
          levelName: 'Level 1',
          categoryName: 'Juniors',
          ...counts,
          passRate: null,
        },
      ],
      byLevel: [{ examLevelId: LEVEL, levelName: 'Level 1', sequence: 1, exams: 1, ...counts }],
    }),
    top: vi.spyOn(schoolAdminDashboardService, 'fetchTopPerformers').mockResolvedValue({
      generatedAt: AT,
      timeZone: TZ,
      range: PERIOD,
      totalStudents: 1,
      items: [
        {
          schoolRank: 1,
          studentId: 'student-1',
          studentName: 'Asha Rao',
          grade: 10,
          categoryName: 'Juniors',
          examId: EXAM,
          examTitle: 'Mock Exam 1',
          levelName: 'Level 1',
          percentage: 95,
          marksObtained: 95,
          totalMarks: 100,
          outcome: 'PASS',
          examRank: 3,
        },
      ],
    }),
    ranking: vi.spyOn(schoolAdminDashboardService, 'fetchRanking').mockResolvedValue(RANKING),
  };
}

function renderDashboard(url = '/app/school-admin') {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'School Admin',
      roles: [ROLES.SCHOOL_ADMIN],
      permissions: ['school-admin-dashboard:view', 'students:read', 'payments:read'],
      dashboard: ROLES.SCHOOL_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: '/app/school-admin', element: <SchoolAdminDashboard /> }],
    { initialEntries: [url] },
  );
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </Provider>,
  );
  return router;
}

const section = (name: RegExp) =>
  screen.getByRole('heading', { name }).closest('section') as HTMLElement;

describe('School Admin dashboard', () => {
  let widgets: ReturnType<typeof mockWidgets>;
  let payments: Spy<'fetchPayments'>;

  beforeEach(() => {
    vi.spyOn(schoolAdminDashboardService, 'fetchOverview').mockResolvedValue(OVERVIEW);
    widgets = mockWidgets();
    payments = vi.spyOn(schoolAdminDashboardService, 'fetchPayments').mockResolvedValue(PAYMENTS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the school and every widget, with bulk uploads marked as not available', async () => {
    renderDashboard();

    expect(await screen.findByRole('heading', { name: 'Green Hill School' })).toBeInTheDocument();
    expect(await within(section(/Registered students/)).findAllByText('250')).not.toHaveLength(0);
    expect(within(section(/Registered students/)).getByText('Grade 10')).toBeInTheDocument();
    expect(await within(section(/^Payment status$/)).findAllByText('200')).not.toHaveLength(0);
    const exams = section(/^Exams/);
    expect(await within(exams).findByText('Mock Exam 1')).toBeInTheDocument();
    expect(within(exams).getByText('150')).toBeInTheDocument();
    const performance = section(/Attendance and pass rates/);
    expect(await within(performance).findAllByText('90%')).not.toHaveLength(0);
    // A pass rate with nothing published is "—", never 0 %.
    expect(within(performance).getAllByText('—').length).toBeGreaterThan(0);
    expect(await within(section(/Top performers/)).findByText('Asha Rao')).toBeInTheDocument();
    expect(await within(section(/School ranking/)).findByText('#5')).toBeInTheDocument();
    expect(within(section(/School ranking/)).getByText(/of 40 ranked schools/)).toBeInTheDocument();
    expect(within(section(/Bulk uploads/)).getByText('Not available yet')).toBeInTheDocument();

    // Destination pages do not exist for School Admins yet: figures are not links.
    expect(within(section(/Registered students/)).queryByRole('link')).not.toBeInTheDocument();
  });

  it('never sends a school id, and sends each widget only the filters it supports', async () => {
    renderDashboard(
      `/app/school-admin?from=2026-01-01&to=2026-03-31&grade=10&examLevelId=${LEVEL}&schoolId=evil`,
    );
    await screen.findByText('Asha Rao');

    const range = { from: '2026-01-01', to: '2026-03-31' };
    expect(widgets.students).toHaveBeenLastCalledWith({ grade: 10 }, expect.anything());
    expect(payments).toHaveBeenLastCalledWith({ ...range, grade: 10 }, expect.anything());
    expect(widgets.exams).toHaveBeenLastCalledWith(
      { examLevelId: LEVEL, limit: 5 },
      expect.anything(),
    );
    expect(widgets.performance).toHaveBeenLastCalledWith(
      { ...range, grade: 10, examLevelId: LEVEL },
      expect.anything(),
    );
    // Ranking compares schools: no grade filter.
    expect(widgets.ranking).toHaveBeenLastCalledWith(
      { ...range, examLevelId: LEVEL },
      expect.anything(),
    );
    for (const spy of [widgets.students, payments, widgets.exams, widgets.performance]) {
      for (const [params] of spy.mock.calls) expect(params).not.toHaveProperty('schoolId');
    }
  });

  it('shows a failed widget with its own retry while the others load', async () => {
    payments.mockReset();
    payments.mockRejectedValueOnce(new ApiError('server')).mockResolvedValueOnce(PAYMENTS);
    const user = userEvent.setup();
    renderDashboard();

    expect(await screen.findByText('Payment status could not be loaded')).toBeInTheDocument();
    expect(within(section(/^Payment status$/)).queryByText('0')).not.toBeInTheDocument();
    expect(await within(section(/Registered students/)).findAllByText('250')).not.toHaveLength(0);
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();

    await user.click(
      within(section(/^Payment status$/)).getByRole('button', { name: 'Try again' }),
    );
    expect(await within(section(/^Payment status$/)).findAllByText('200')).not.toHaveLength(0);
  });

  it('reloads every widget on manual refresh', async () => {
    const user = userEvent.setup();
    renderDashboard();
    await screen.findByText('Asha Rao');
    const before = widgets.ranking.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    await vi.waitFor(() => {
      expect(widgets.ranking.mock.calls.length).toBeGreaterThan(before);
      expect(payments.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('explains when the school is not ranked', async () => {
    widgets.ranking.mockResolvedValue({
      ...RANKING,
      school: {
        status: 'TOO_FEW_RESULTS',
        rank: null,
        averagePercentage: 80,
        results: 2,
        passRate: 100,
      },
    });
    renderDashboard();
    await screen.findByRole('heading', { name: /School ranking/ });
    expect(
      await within(section(/School ranking/)).findByText(/Not ranked: your school has 2 published/),
    ).toBeInTheDocument();
  });
});
