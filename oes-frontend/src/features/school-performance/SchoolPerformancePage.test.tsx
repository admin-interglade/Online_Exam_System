import { type ReactElement } from 'react';
import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { type Role, ROLES } from '@/constants/roles';
import { schoolPerformanceService } from '@/services/school-performance/school-performance-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import {
  type Figures,
  type PerformanceOptions,
  type Rank,
  type Rankings,
  type SchoolDetail,
  type SectionPerformance,
  type Share,
} from '@/types/school-performance';

import { SchoolPerformanceDetailPage } from './SchoolPerformanceDetailPage';
import { SchoolPerformancePage } from './SchoolPerformancePage';
import { SharedReportDetailPage } from './SharedReportDetailPage';
import { SharedReportsPage } from './SharedReportsPage';

const GREEN = '11111111-1111-4111-8111-111111111111';
const LAKE = '22222222-2222-4222-8222-222222222222';
const SMALL = '44444444-4444-4444-8444-444444444444';
const EXAM = '33333333-3333-4333-8333-333333333333';
const LEVEL = '55555555-5555-4555-8555-555555555555';
const CATEGORY = '66666666-6666-4666-8666-666666666666';
const SHARE = '77777777-7777-4777-8777-777777777777';
const PATH = '/app/organization-admin/school-performance';
const DETAIL_PATH = `${PATH}/schools/:schoolId`;
const PERIOD = { from: '2025-12-05', to: '2026-12-04' };

const school = (id: string, name: string, isActive = true) => ({ id, code: null, name, isActive });

const OPTIONS: PerformanceOptions = {
  timeZone: 'Asia/Kolkata',
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  metrics: [
    { metric: 'AVERAGE_SCORE', label: 'Average', definition: 'Mean best score.', minimumSample: 5 },
    { metric: 'PASS_RATE', label: 'Pass', definition: 'Passed ÷ results.', minimumSample: 5 },
    { metric: 'QUALIFIERS', label: 'Qualifiers', definition: 'Unique.', minimumSample: 5 },
    { metric: 'PARTICIPATION', label: 'Part', definition: 'Appeared.', minimumSample: 5 },
  ],
  schools: [school(GREEN, 'Green School'), school(LAKE, 'Lake School'), school(SMALL, 'Small')],
  categories: [{ id: CATEGORY, name: 'Juniors', isActive: true }],
  examLevels: [{ id: LEVEL, name: 'Level 1', sequence: 1, isActive: true }],
  exams: [
    {
      id: EXAM,
      code: 'E1',
      title: 'Olympiad',
      examLevelId: LEVEL,
      categoryId: CATEGORY,
      startsAt: null,
    },
  ],
  compare: { min: 2, max: 10 },
  examCycleAvailable: false,
};

const FIGURES: Figures = {
  registered: 9,
  appeared: 8,
  absent: 1,
  participationRate: 88.9,
  results: 7,
  passed: 7,
  failed: 0,
  passRate: 100,
  averageScore: 72.86,
  qualifiers: 6,
};

const RANKINGS: Rankings = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  metric: { metric: 'PASS_RATE', label: 'Pass', definition: 'Passed ÷ results.' },
  filters: { period: PERIOD, categoryId: null, examLevelId: null, examId: null },
  rankedSchools: 2,
  participatingSchools: 3,
  items: [
    {
      rank: 1,
      status: 'RANKED',
      school: school(GREEN, 'Green School'),
      value: 100,
      sampleSize: 7,
      minimumSample: 5,
      figures: FIGURES,
    },
    {
      rank: 1,
      status: 'RANKED',
      school: school(LAKE, 'Lake School'),
      value: 100,
      sampleSize: 5,
      minimumSample: 5,
      figures: FIGURES,
    },
    {
      rank: null,
      status: 'INSUFFICIENT_DATA',
      school: school(SMALL, 'Small'),
      value: 100,
      sampleSize: 3,
      minimumSample: 5,
      figures: FIGURES,
    },
  ],
  page: { page: 1, pageSize: 20, totalItems: 3, totalPages: 1 },
};

const HEATMAP: SectionPerformance = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  exam: {
    id: EXAM,
    code: 'E1',
    title: 'Olympiad',
    startsAt: null,
    level: { id: LEVEL, name: 'Level 1' },
    category: { id: CATEGORY, name: 'Juniors' },
  },
  sections: ['Algebra', 'Geometry'],
  organization: {
    whole: { average: 60, students: 10 },
    cells: [
      { section: 'Algebra', average: 59.38, students: 10 },
      { section: 'Geometry', average: 32.73, students: 6 },
    ],
  },
  schools: [
    {
      school: school(LAKE, 'Lake School'),
      whole: { average: 56.67, students: 6 },
      cells: [
        { section: 'Algebra', average: 56.67, students: 6 },
        { section: 'Geometry', average: 0, students: 6 },
      ],
    },
    {
      school: school(SMALL, 'Small'),
      whole: { average: 50, students: 5 },
      cells: [
        { section: 'Algebra', average: 50, students: 5 },
        { section: 'Geometry', average: null, students: 0 },
      ],
    },
  ],
};

const rank = (value: number | null, position: number | null): Rank => ({
  rank: position,
  status: position === null ? 'INSUFFICIENT_DATA' : 'RANKED',
  value,
  sampleSize: 7,
  minimumSample: 5,
  rankedSchools: 3,
});

const DETAIL: SchoolDetail = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  filters: { period: PERIOD, categoryId: null, examLevelId: null, examId: EXAM },
  school: school(GREEN, 'Green School'),
  figures: FIGURES,
  ranks: {
    AVERAGE_SCORE: rank(72.86, 1),
    PASS_RATE: rank(100, 1),
    QUALIFIERS: rank(6, 1),
    PARTICIPATION: rank(88.9, 3),
  },
  qualifiersByLevel: [
    {
      level: { id: LEVEL, name: 'Level 1', sequence: 1 },
      nextLevel: null,
      studentsWithResults: 5,
      qualifiers: 0,
      qualificationRate: null,
    },
  ],
  organization: { averageScore: 66.67, passRate: 85, participationRate: 95 },
  exams: [],
  sections: null,
};

function renderAt(url: string, role: Role, routes: { path: string; element: ReactElement }[]) {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'user-1',
      displayName: 'User',
      roles: [role],
      permissions: ['organization-admin-dashboard:view', 'results:read', 'reports:read'],
      dashboard: role,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </Provider>,
  );
  return router;
}

const renderPage = (url = PATH) =>
  renderAt(url, ROLES.ORGANIZATION_ADMIN, [
    { path: PATH, element: <SchoolPerformancePage /> },
    { path: DETAIL_PATH, element: <SchoolPerformanceDetailPage /> },
  ]);

describe('School performance page', () => {
  let fetchRankings: MockInstance<typeof schoolPerformanceService.fetchRankings>;

  beforeEach(() => {
    vi.spyOn(schoolPerformanceService, 'fetchOptions').mockResolvedValue(OPTIONS);
    fetchRankings = vi.spyOn(schoolPerformanceService, 'fetchRankings').mockResolvedValue(RANKINGS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ranks schools with shared ranks and leaves small samples unranked', async () => {
    renderPage(`${PATH}?metric=PASS_RATE`);
    const green = (await screen.findByRole('link', { name: 'Green School' })).closest('tr');
    const lake = screen.getByRole('link', { name: 'Lake School' }).closest('tr');
    const small = screen.getByRole('link', { name: 'Small' }).closest('tr');
    expect(within(green as HTMLElement).getByText('#1')).toBeInTheDocument();
    expect(within(lake as HTMLElement).getByText('#1')).toBeInTheDocument();
    expect(within(small as HTMLElement).getByText('Too few results')).toBeInTheDocument();
    expect(screen.getByText(/2 of 3 participating schools ranked/)).toBeInTheDocument();
    expect(fetchRankings).toHaveBeenCalledWith(
      { metric: 'PASS_RATE', page: 1, pageSize: 20 },
      expect.anything(),
    );
  });

  it('switches the metric through the URL and never sends an organization id', async () => {
    const router = renderPage();
    await screen.findByRole('link', { name: 'Green School' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Participation' }));
    expect(router.state.location.search).toBe('?metric=PARTICIPATION');
    expect(fetchRankings).toHaveBeenLastCalledWith(
      expect.objectContaining({ metric: 'PARTICIPATION' }),
      expect.anything(),
    );
    for (const [params] of fetchRankings.mock.calls) {
      expect(params).not.toHaveProperty('organizationId');
    }
  });

  it('opens a school with the filters kept, and comes back with them', async () => {
    const fetchSchool = vi.spyOn(schoolPerformanceService, 'fetchSchool').mockResolvedValue(DETAIL);
    vi.spyOn(schoolPerformanceService, 'fetchShares').mockResolvedValue({ items: [] });
    const router = renderPage(`${PATH}?examId=${EXAM}&metric=PASS_RATE`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Green School' }));
    expect(await screen.findByRole('heading', { name: 'Green School' })).toBeInTheDocument();
    expect(fetchSchool).toHaveBeenCalledWith(GREEN, { examId: EXAM }, expect.anything());
    await user.click(screen.getByRole('link', { name: /Back to school performance/ }));
    expect(router.state.location.pathname).toBe(PATH);
    expect(router.state.location.search).toBe(`?examId=${EXAM}&metric=PASS_RATE`);
  });

  it('asks for an exam before drawing the heatmap', async () => {
    const fetchSections = vi.spyOn(schoolPerformanceService, 'fetchSectionPerformance');
    renderPage(`${PATH}?view=heatmap`);
    expect(await screen.findByText('Choose an exam')).toBeInTheDocument();
    expect(fetchSections).not.toHaveBeenCalled();
  });

  it('shows heatmap values with no data distinct from 0, and a plain table', async () => {
    vi.spyOn(schoolPerformanceService, 'fetchSectionPerformance').mockResolvedValue(HEATMAP);
    renderPage(`${PATH}?view=heatmap&examId=${EXAM}`);
    const lake = (await screen.findByRole('link', { name: 'Lake School' })).closest('tr');
    const small = screen.getByRole('link', { name: 'Small' }).closest('tr');
    expect(within(lake as HTMLElement).getByText('0%')).toBeInTheDocument();
    expect(within(small as HTMLElement).getByText('No data')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('switch', { name: 'Show as plain table' }));
    expect(within(small as HTMLElement).getByText('(0)')).toBeInTheDocument();
  });

  it('compares the chosen schools only once at least two are chosen', async () => {
    const fetchComparison = vi.spyOn(schoolPerformanceService, 'fetchComparison');
    renderPage(`${PATH}?view=compare&schools=${GREEN}`);
    expect(await screen.findByText('Choose at least 2 schools to compare.')).toBeInTheDocument();
    expect(fetchComparison).not.toHaveBeenCalled();
  });

  it('starts an export of the ranking and offers the finished file', async () => {
    const create = vi.spyOn(schoolPerformanceService, 'createExport').mockResolvedValue({
      id: 'x1',
      reportType: 'RANKING',
      format: 'XLSX',
      status: 'PENDING',
      rowCount: null,
      fileName: null,
      sizeBytes: null,
      requestedAt: '2026-12-04T10:00:00.000Z',
      completedAt: null,
      expiresAt: null,
      error: null,
      downloadAvailable: false,
    });
    vi.spyOn(schoolPerformanceService, 'fetchExports').mockResolvedValue([
      {
        id: 'x0',
        reportType: 'HEATMAP',
        format: 'CSV',
        status: 'COMPLETED',
        rowCount: 3,
        fileName: 'section-performance-2026-12-04.csv',
        sizeBytes: 900,
        requestedAt: '2026-12-04T09:00:00.000Z',
        completedAt: '2026-12-04T09:00:02.000Z',
        expiresAt: '2026-12-05T09:00:02.000Z',
        error: null,
        downloadAvailable: true,
      },
    ]);
    const download = vi
      .spyOn(schoolPerformanceService, 'downloadExport')
      .mockResolvedValue(new Blob(['x']));
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });

    renderPage(`${PATH}?view=exports&metric=QUALIFIERS`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Create export' }));
    expect(create).toHaveBeenCalledWith({
      reportType: 'RANKING',
      format: 'XLSX',
      filters: { metric: 'QUALIFIERS' },
    });
    await user.click(screen.getByRole('button', { name: 'Download Section heatmap CSV' }));
    expect(download).toHaveBeenCalledWith('x0');
  });
});

describe('Sharing a school report', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shares with the listed admins once, with the current filters', async () => {
    vi.spyOn(schoolPerformanceService, 'fetchSchool').mockResolvedValue(DETAIL);
    vi.spyOn(schoolPerformanceService, 'fetchShares').mockResolvedValue({ items: [] });
    vi.spyOn(schoolPerformanceService, 'fetchRecipients').mockResolvedValue({
      school: school(GREEN, 'Green School'),
      recipients: [{ id: 'a1', name: 'Asha', email: 'asha@example.com' }],
    });
    const share: Share = {
      id: SHARE,
      school: { id: GREEN, name: 'Green School' },
      sharedAt: '2026-12-04T10:00:00.000Z',
      sharedBy: { id: 'user-1', name: 'User' },
      message: null,
      recipients: [
        {
          id: 'a1',
          name: 'Asha',
          email: 'asha@example.com',
          deliveryStatus: 'SENT',
          deliveredAt: '2026-12-04T10:00:00.000Z',
          viewedAt: null,
        },
      ],
      report: DETAIL,
    };
    const create = vi
      .spyOn(schoolPerformanceService, 'createShare')
      .mockResolvedValue({ share, replayed: false });

    renderPage(`${PATH}/schools/${GREEN}?examId=${EXAM}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Share with school admins' }));
    expect(await screen.findByText('Asha · asha@example.com')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Message/), 'Well done');
    await user.click(screen.getByRole('button', { name: 'Share report' }));
    expect(create).toHaveBeenCalledTimes(1);
    const request = create.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      schoolId: GREEN,
      filters: { examId: EXAM },
      message: 'Well done',
    });
    expect(request?.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('Shared reports (School Admin)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const renderShared = (url: string) =>
    renderAt(url, ROLES.SCHOOL_ADMIN, [
      { path: '/app/school/shared-reports', element: <SharedReportsPage /> },
      { path: '/app/school/shared-reports/:shareId', element: <SharedReportDetailPage /> },
    ]);

  it('lists the reports shared with the school and opens one', async () => {
    vi.spyOn(schoolPerformanceService, 'fetchSharedReports').mockResolvedValue({
      items: [{ id: SHARE, sharedAt: '2026-12-04T10:00:00.000Z', sharedBy: 'Olga', message: 'Hi' }],
      page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    });
    const fetchOne = vi.spyOn(schoolPerformanceService, 'fetchSharedReport').mockResolvedValue({
      id: SHARE,
      sharedAt: '2026-12-04T10:00:00.000Z',
      sharedBy: 'Olga',
      message: 'Hi',
      report: DETAIL,
    });
    renderShared('/app/school/shared-reports');
    expect(await screen.findByText('Olga')).toBeInTheDocument();
    const user = userEvent.setup();
    const row = screen.getByText('Olga').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('link'));
    expect(await screen.findByRole('heading', { name: 'Green School' })).toBeInTheDocument();
    expect(fetchOne).toHaveBeenCalledWith(SHARE, expect.anything());
    expect(screen.getByText('72.86%')).toBeInTheDocument();
  });

  it('says when a report was not shared with the school', async () => {
    const { ApiError } = await import('@/services/api/api-error');
    vi.spyOn(schoolPerformanceService, 'fetchSharedReport').mockRejectedValue(
      new ApiError('notFound'),
    );
    renderShared(`/app/school/shared-reports/${SHARE}`);
    expect(
      await screen.findByText('This report was not shared with your school.'),
    ).toBeInTheDocument();
  });
});
