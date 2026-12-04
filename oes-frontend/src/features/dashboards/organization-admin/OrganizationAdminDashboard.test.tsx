import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { organizationDashboardService } from '@/services/organization-dashboard/organization-dashboard-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import {
  type OrgDashboardOverview,
  type OrgSchoolDashboard,
  type OrgSummary,
  type OrgTopSchools,
  type OrgWidgetAvailability,
  type Participation,
} from '@/types/organization-dashboard';

import { OrganizationAdminDashboard } from './OrganizationAdminDashboard';
import { OrganizationSchoolDashboard } from './OrganizationSchoolDashboard';

const AT = '2026-12-04T06:00:00.000Z';
const TZ = 'Asia/Kolkata';
const SCHOOL = '11111111-1111-4111-8111-111111111111';
const LEVEL = '22222222-2222-4222-8222-222222222222';
const CATEGORY = '33333333-3333-4333-8333-333333333333';
const EXAM = '44444444-4444-4444-8444-444444444444';
const PERIOD = { from: '2025-12-05', to: '2026-12-04' };
const stamp = { generatedAt: AT, timeZone: TZ, range: PERIOD };
const ALL = ['period', 'schoolId', 'categoryId', 'examLevelId', 'examId'] as const;
const on = (filters: OrgWidgetAvailability['filters']): OrgWidgetAvailability => ({
  available: true,
  reason: null,
  filters,
});

const OVERVIEW: OrgDashboardOverview = {
  generatedAt: AT,
  organization: { id: 'org-1', code: 'NSO', name: 'National Science Olympiad' },
  timeZone: TZ,
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  widgets: {
    summary: on(['schoolId', 'categoryId']),
    registrations: on([...ALL]),
    examPerformance: on([...ALL]),
    topSchools: on(['period', 'categoryId', 'examLevelId', 'examId']),
    proctoring: on([...ALL]),
  },
  filters: { examCycle: { available: false, reason: 'NOT_IMPLEMENTED' } },
  filterOptions: {
    schools: [{ id: SCHOOL, code: 'GH', name: 'Green Hill School', isActive: true }],
    categories: [{ id: CATEGORY, name: 'Juniors', isActive: true }],
    examLevels: [{ id: LEVEL, name: 'Level 1', sequence: 1, isActive: true }],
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

const counts = { total: 120, active: 100, pendingPayment: 15, inactive: 5 };
const SUMMARY: OrgSummary = {
  generatedAt: AT,
  schools: { total: 4, active: 3, inactive: 1 },
  students: { ...counts, byStatus: [], atUnlistedSchool: 2 },
  bySchool: [
    { schoolId: SCHOOL, code: 'GH', name: 'Green Hill School', isActive: true, ...counts },
  ],
};

const participation: Participation = {
  registered: 40,
  appeared: 36,
  absent: 4,
  resultsPublished: 30,
  resultsPending: 6,
  passed: 24,
  failed: 6,
  participationRate: 90,
  passRate: 80,
};

const funnel = [
  { stage: 'REGISTERED' as const, count: 50, fromPrevious: null, fromRegistered: null },
  {
    stage: 'PAID' as const,
    count: 40,
    fromPrevious: { denominatorStage: 'REGISTERED' as const, denominator: 50, rate: 80 },
    fromRegistered: { denominatorStage: 'REGISTERED' as const, denominator: 50, rate: 80 },
  },
];

const TOP: OrgTopSchools = {
  ...stamp,
  criteria: {
    metric: 'performance',
    description: 'Mean of best published percentages.',
    minimum: { field: 'results', value: 5 },
    tieRule: 'SHARED_RANK',
    displayOrder: 'results desc, name',
  },
  rankedSchools: 1,
  participatingSchools: 2,
  organizationAveragePercentage: 61.5,
  items: [
    {
      rank: 1,
      schoolId: SCHOOL,
      code: 'GH',
      name: 'Green Hill School',
      totalStudents: 120,
      registered: 40,
      appeared: 36,
      participationRate: 90,
      results: 30,
      averagePercentage: 72.4,
      passRate: 80,
    },
  ],
};

const proctoringCounts = {
  incidents: 7,
  bySeverity: [
    { severity: 'CRITICAL', count: 2 },
    { severity: 'WARNING', count: 5 },
  ],
  attemptsWithIncidents: 3,
  reviews: { total: 4, byStatus: [], pending: 1, reviewed: 3 },
};

const SCHOOL_DASHBOARD: OrgSchoolDashboard = {
  ...stamp,
  school: { id: SCHOOL, code: 'GH', name: 'Green Hill School', city: 'Pune', isActive: true },
  students: counts,
  registrations: { funnel },
  payments: { total: 0, byStatus: [], byGroup: [] },
  performance: { totals: { exams: 1, ...participation }, averagePercentage: 72.4, byExam: [] },
  proctoring: proctoringCounts,
};

type Spy<K extends keyof typeof organizationDashboardService> = MockInstance<
  (typeof organizationDashboardService)[K]
>;

function render$(url: string) {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: [ROLES.ORGANIZATION_ADMIN],
      permissions: ['organization-admin-dashboard:view', 'schools:manage'],
      dashboard: ROLES.ORGANIZATION_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/app/organization-admin', element: <OrganizationAdminDashboard /> },
      {
        path: '/app/organization-admin/schools/:schoolId',
        element: <OrganizationSchoolDashboard />,
      },
    ],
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

describe('Organization Admin dashboard', () => {
  let summary: Spy<'fetchSummary'>;
  let top: Spy<'fetchTopSchools'>;
  let registrations: Spy<'fetchRegistrations'>;
  let school: Spy<'fetchSchool'>;

  beforeEach(() => {
    vi.spyOn(organizationDashboardService, 'fetchOverview').mockResolvedValue(OVERVIEW);
    summary = vi.spyOn(organizationDashboardService, 'fetchSummary').mockResolvedValue(SUMMARY);
    registrations = vi
      .spyOn(organizationDashboardService, 'fetchRegistrations')
      .mockResolvedValue({ ...stamp, funnel, trend: { granularity: 'WEEK', points: [] } });
    vi.spyOn(organizationDashboardService, 'fetchExamPerformance').mockResolvedValue({
      ...stamp,
      totals: { exams: 1, ...participation },
      byLevel: [],
      byExam: [],
      bySchool: [],
    });
    top = vi.spyOn(organizationDashboardService, 'fetchTopSchools').mockResolvedValue(TOP);
    vi.spyOn(organizationDashboardService, 'fetchProctoring').mockResolvedValue({
      ...stamp,
      totals: proctoringCounts,
      byEventType: [{ eventType: 'TAB_SWITCH', incidents: 7 }],
      bySchool: [],
    });
    school = vi
      .spyOn(organizationDashboardService, 'fetchSchool')
      .mockResolvedValue(SCHOOL_DASHBOARD);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the organization and every widget, with exam cycles marked as not available', async () => {
    render$('/app/organization-admin');

    expect(
      await screen.findByRole('heading', { name: 'National Science Olympiad' }),
    ).toBeInTheDocument();
    expect(await within(section(/^Schools and students$/)).findAllByText('120')).not.toHaveLength(
      0,
    );
    expect(within(section(/Registration funnel/)).getAllByText(/80% of 50/).length).toBeGreaterThan(
      0,
    );
    expect(await within(section(/Exam performance/)).findAllByText('90%')).not.toHaveLength(0);
    expect(await within(section(/Top schools/)).findByText('72.4%')).toBeInTheDocument();
    expect(await within(section(/Proctoring/)).findAllByText('7')).not.toHaveLength(0);
    expect(screen.getByPlaceholderText('Not available yet')).toBeDisabled();
  });

  it('never sends an organization id, and sends each widget only its filters', async () => {
    render$(
      `/app/organization-admin?from=2026-01-01&to=2026-03-31&schoolId=${SCHOOL}&organizationId=evil`,
    );
    await screen.findByText('72.4%');

    expect(summary).toHaveBeenLastCalledWith({ schoolId: SCHOOL }, expect.anything());
    expect(registrations).toHaveBeenLastCalledWith(
      { from: '2026-01-01', to: '2026-03-31', schoolId: SCHOOL },
      expect.anything(),
    );
    // Top schools compares schools: no school filter.
    expect(top).toHaveBeenLastCalledWith(
      { from: '2026-01-01', to: '2026-03-31', metric: 'performance', limit: 10 },
      expect.anything(),
    );
    for (const [params] of summary.mock.calls) expect(params).not.toHaveProperty('organizationId');
  });

  it('switches the ranking metric', async () => {
    const user = userEvent.setup();
    render$('/app/organization-admin');
    await screen.findByText('72.4%');

    const participationButton = screen.getByRole('button', { name: 'Participation' });
    await user.click(participationButton);
    expect(participationButton).toHaveAttribute('aria-pressed', 'true');
    expect(top).toHaveBeenLastCalledWith(
      expect.objectContaining({ metric: 'participation' }),
      expect.anything(),
    );
  });

  it('shows a failed widget with its own retry while the others load', async () => {
    summary.mockReset();
    summary.mockRejectedValueOnce(new ApiError('server')).mockResolvedValueOnce(SUMMARY);
    const user = userEvent.setup();
    render$('/app/organization-admin');

    expect(await screen.findByText('Schools and students could not be loaded')).toBeInTheDocument();
    expect(await screen.findByText('72.4%')).toBeInTheDocument();
    await user.click(
      within(section(/^Schools and students$/)).getByRole('button', { name: 'Try again' }),
    );
    expect(await within(section(/^Schools and students$/)).findAllByText('120')).not.toHaveLength(
      0,
    );
  });

  it('drills down to a school keeping the filters, and links back with them', async () => {
    const user = userEvent.setup();
    const router = render$(
      `/app/organization-admin?from=2026-01-01&to=2026-03-31&examLevelId=${LEVEL}`,
    );
    await screen.findByText('72.4%');

    await user.click(
      within(section(/Top schools/)).getByRole('link', { name: 'Green Hill School' }),
    );

    expect(router.state.location.pathname).toBe(`/app/organization-admin/schools/${SCHOOL}`);
    expect(await screen.findByRole('heading', { name: 'Green Hill School' })).toBeInTheDocument();
    expect(school).toHaveBeenLastCalledWith(
      SCHOOL,
      { from: '2026-01-01', to: '2026-03-31', examLevelId: LEVEL },
      expect.anything(),
    );
    expect(screen.getByRole('link', { name: /School details/ })).toHaveAttribute(
      'href',
      `/app/schools/${SCHOOL}`,
    );
    expect(
      screen.getByRole('link', { name: /Back to the organization dashboard/ }),
    ).toHaveAttribute(
      'href',
      `/app/organization-admin?from=2026-01-01&to=2026-03-31&examLevelId=${LEVEL}`,
    );
  });

  it('says a school outside the organization was not found', async () => {
    school.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    render$(`/app/organization-admin/schools/${SCHOOL}`);
    expect(await screen.findByText('School not found')).toBeInTheDocument();
  });
});
