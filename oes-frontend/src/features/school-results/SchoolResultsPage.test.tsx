import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { schoolResultsService } from '@/services/school-results/school-results-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import {
  type ReportExport,
  type SchoolResultRow,
  type SchoolResultsOptions,
  type SectionPerformance,
} from '@/types/school-results';

import { SchoolResultsPage } from './SchoolResultsPage';

const LEVEL1 = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'L1',
  name: 'Level 1',
  sequence: 1,
};
const LEVEL2 = {
  id: '22222222-2222-4222-8222-222222222222',
  code: 'L2',
  name: 'Level 2',
  sequence: 2,
};
const EXAM = '33333333-3333-4333-8333-333333333333';
const PATH = '/app/school/results';

const OPTIONS: SchoolResultsOptions = {
  school: { id: 'school-1', code: 'GHS-01', name: 'Green Hill School' },
  timeZone: 'Asia/Kolkata',
  today: '2026-12-04',
  grades: [9, 10],
  examLevels: [LEVEL1, LEVEL2],
  exams: [
    {
      id: EXAM,
      code: 'MOCK-1',
      title: 'Mock Exam',
      examLevelId: LEVEL1.id,
      examDate: '2026-10-25',
    },
  ],
  exportLimits: { maxRows: { XLSX: 10000, PDF: 2000 }, retentionHours: 24 },
  minimumComparisonResults: 5,
};

const row = (overrides: Partial<SchoolResultRow>): SchoolResultRow => ({
  studentId: '44444444-4444-4444-8444-444444444444',
  studentName: 'Rahul Sharma',
  grade: 10,
  exam: { id: EXAM, code: 'MOCK-1', title: 'Mock Exam' },
  examLevel: LEVEL1,
  examDate: '2026-10-25',
  score: { marksObtained: 85, totalMarks: 100, percentage: 85 },
  resultStatus: 'PASS',
  qualificationStatus: 'QUALIFIED',
  nextEligibleLevel: LEVEL2,
  publishedAt: '2026-10-30T10:00:00.000Z',
  ...overrides,
});

const RESULTS = {
  items: [
    row({}),
    row({
      studentId: '55555555-5555-4555-8555-555555555555',
      studentName: 'Amit Kumar',
      score: null,
      resultStatus: 'PENDING',
      qualificationStatus: 'PENDING',
      nextEligibleLevel: null,
    }),
  ],
  page: { page: 1, pageSize: 20, totalItems: 2, totalPages: 1 },
};

const SECTIONS: SectionPerformance = {
  exam: { id: EXAM, code: 'MOCK-1', title: 'Mock Exam', examDate: '2026-10-25', level: LEVEL1 },
  grade: null,
  totals: {
    schoolAverage: 76.8,
    overallAverage: 74.8,
    difference: 2,
    schoolStudents: 40,
    overallStudents: 400,
    comparison: 'AVAILABLE',
  },
  sections: [
    {
      sectionName: 'Mathematics',
      schoolAverage: 78.5,
      overallAverage: 72.5,
      difference: 6,
      schoolStudents: 40,
      overallStudents: 400,
      comparison: 'AVAILABLE',
    },
    {
      sectionName: 'Science',
      schoolAverage: 75,
      overallAverage: null,
      difference: null,
      schoolStudents: 40,
      overallStudents: 0,
      comparison: 'TOO_FEW_RESULTS',
    },
  ],
  minimumComparisonResults: 5,
};

const exportItem = (overrides: Partial<ReportExport>): ReportExport => ({
  id: 'export-1',
  reportType: 'RESULTS',
  format: 'XLSX',
  status: 'COMPLETED',
  rowCount: 2,
  fileName: 'examination-results-2026-12-04.xlsx',
  sizeBytes: 6144,
  requestedAt: '2026-12-04T06:00:00.000Z',
  completedAt: '2026-12-04T06:00:05.000Z',
  expiresAt: '2026-12-05T06:00:05.000Z',
  error: null,
  downloadAvailable: true,
  ...overrides,
});

function renderPage(url = PATH) {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'School Admin',
      roles: [ROLES.SCHOOL_ADMIN],
      permissions: ['results:read', 'reports:read'],
      dashboard: ROLES.SCHOOL_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: PATH, element: <SchoolResultsPage /> }], {
    initialEntries: [url],
  });
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </Provider>,
  );
  return router;
}

describe('School results and reports page', () => {
  let fetchResults: MockInstance<typeof schoolResultsService.fetchResults>;

  beforeEach(() => {
    vi.spyOn(schoolResultsService, 'fetchOptions').mockResolvedValue(OPTIONS);
    fetchResults = vi.spyOn(schoolResultsService, 'fetchResults').mockResolvedValue(RESULTS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the school’s results with statuses, hiding unpublished marks', async () => {
    renderPage();
    expect(await screen.findByText('Green Hill School · GHS-01')).toBeInTheDocument();
    const rahul = (await screen.findByText('Rahul Sharma')).closest('tr') as HTMLElement;
    expect(within(rahul).getByText('85 / 100')).toBeInTheDocument();
    expect(within(rahul).getByText('Pass')).toBeInTheDocument();
    expect(within(rahul).getByText('Qualified')).toBeInTheDocument();
    const amit = screen.getByText('Amit Kumar').closest('tr') as HTMLElement;
    expect(within(amit).getAllByText('Pending')).toHaveLength(2);
    expect(within(amit).getByTitle('Not published yet')).toHaveTextContent('—');
    // The request never carries a school id.
    expect(fetchResults.mock.calls[0]?.[0]).not.toHaveProperty('schoolId');
  });

  it('applies filters to the URL and the request', async () => {
    const router = renderPage();
    await screen.findByText('Rahul Sharma');
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: /Result status/ }));
    await user.click(await screen.findByRole('option', { name: 'Pending' }));
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(router.state.location.search).toBe('?resultStatus=PENDING');
    expect(fetchResults).toHaveBeenLastCalledWith(
      expect.objectContaining({ resultStatus: 'PENDING', page: 1 }),
      expect.anything(),
    );
  });

  it('shows the results section error without breaking the page', async () => {
    fetchResults.mockRejectedValue(new ApiError('server'));
    renderPage();
    expect(await screen.findByText('The results could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Section-wise performance/ })).toBeInTheDocument();
  });

  it('compares sections with the overall average, aggregates only', async () => {
    const fetchSections = vi
      .spyOn(schoolResultsService, 'fetchSectionPerformance')
      .mockResolvedValue(SECTIONS);
    renderPage(`${PATH}?view=sections&examId=${EXAM}`);
    const maths = (await screen.findByText('Mathematics')).closest('tr') as HTMLElement;
    expect(within(maths).getByText('78.5%')).toBeInTheDocument();
    expect(within(maths).getByText('72.5%')).toBeInTheDocument();
    expect(within(maths).getByText('+6')).toBeInTheDocument();
    const science = screen.getByText('Science').closest('tr') as HTMLElement;
    expect(within(science).getByText('Not enough results')).toBeInTheDocument();
    expect(fetchSections).toHaveBeenCalledWith({ examId: EXAM }, expect.anything());
  });

  it('asks for an exam before comparing sections', async () => {
    const fetchSections = vi.spyOn(schoolResultsService, 'fetchSectionPerformance');
    renderPage(`${PATH}?view=sections`);
    expect(await screen.findByText('Choose an exam')).toBeInTheDocument();
    expect(fetchSections).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Export XLSX' })).toBeDisabled();
  });

  it('starts an export with the current filters and offers the finished file', async () => {
    const create = vi
      .spyOn(schoolResultsService, 'createExport')
      .mockResolvedValue(exportItem({ status: 'PENDING', downloadAvailable: false }));
    vi.spyOn(schoolResultsService, 'fetchExports').mockResolvedValue([
      exportItem({}),
      exportItem({
        id: 'export-2',
        reportType: 'QUALIFIED_STUDENTS',
        format: 'PDF',
        status: 'FAILED',
        downloadAvailable: false,
        error: { code: 'TOO_MANY_ROWS', message: 'Narrow the filters and try again.' },
      }),
    ]);
    const download = vi
      .spyOn(schoolResultsService, 'downloadExport')
      .mockResolvedValue(new Blob(['x']));
    const createObjectURL = vi.fn(() => 'blob:report');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });

    const router = renderPage(`${PATH}?grade=10`);
    await screen.findByText('Rahul Sharma');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Export PDF' }));
    expect(create).toHaveBeenCalledWith({
      reportType: 'RESULTS',
      format: 'PDF',
      filters: { grade: 10 },
      sort: '-examDate,studentName',
    });
    // The Export reports section opens with the list.
    expect(router.state.location.search).toBe('?view=exports&grade=10');
    expect(await screen.findByText('Narrow the filters and try again.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download Examination results XLSX' }));
    expect(download).toHaveBeenCalledWith('export-1');
    expect(createObjectURL).toHaveBeenCalled();
  });
});
