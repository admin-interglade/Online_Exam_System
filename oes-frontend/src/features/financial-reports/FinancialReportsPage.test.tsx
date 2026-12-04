import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { financialReportsService } from '@/services/financial-reports/financial-reports-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import {
  type FinancialReportExport,
  type FinancialReportOptions,
  type SummaryFigures,
} from '@/types/financial-reports';

import { FinancialReportsPage } from './FinancialReportsPage';

const SCHOOL = '11111111-1111-4111-8111-111111111111';
const PERIOD = { from: '2026-11-05', to: '2026-12-04' };
const off = (reason: string, message: string) => ({ available: false as const, reason, message });
const TAX = {
  key: 'tax',
  header: 'Tax amount',
  kind: 'money' as const,
  ...off('NO_TAX_DATA', 'Payments do not record tax.'),
};
const CONTEXT = {
  currency: 'INR',
  period: PERIOD,
  purpose: 'REGISTRATION_FEE' as const,
  timeZone: 'Asia/Kolkata',
};

const OPTIONS: FinancialReportOptions = {
  timeZone: 'Asia/Kolkata',
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  defaultCurrency: 'INR',
  currencies: ['INR'],
  purposes: ['REGISTRATION_FEE', 'EXAM_FEE', 'ALL'],
  defaultPurpose: 'REGISTRATION_FEE',
  statuses: ['PENDING', 'SUCCEEDED', 'FAILED'],
  methods: ['upi'],
  schools: [{ id: SCHOOL, code: 'SCH-1', name: 'Green Hill School', isActive: true }],
  categories: [],
  reportTypes: [
    {
      type: 'TRANSACTIONS',
      title: 'Transactions',
      description: 'One row per payment.',
      columns: [TAX],
      sortFields: ['transactionDate', 'amount'],
      defaultSort: '-transactionDate',
    },
    {
      type: 'SCHOOL_PAYMENT_SUMMARY',
      title: 'School-wise payment summary',
      description: 'Payments per school. Not an invoice report.',
      columns: [],
      sortFields: ['schoolName'],
      defaultSort: 'schoolName',
    },
  ],
  formats: [
    { format: 'XLSX', maxRows: 50000, extension: 'xlsx' },
    { format: 'CSV', maxRows: 100000, extension: 'csv' },
    { format: 'PDF', maxRows: 2000, extension: 'pdf' },
  ],
  retentionDays: 7,
  filters: {
    examCycle: off('NO_EXAM_CYCLES', 'Exams are not grouped into cycles.'),
    paymentModeOffline: off('NO_OFFLINE_PAYMENTS', 'Offline payments are not recorded.'),
  },
  scheduling: off('SCHEDULING_NOT_ENABLED', 'Scheduled reports are not enabled.'),
};

const FIGURES: SummaryFigures = {
  paymentCount: 3,
  totalAmount: '3000.00',
  collectedCount: 2,
  gross: '2000.00',
  refunds: '200.00',
  net: '1800.00',
  pendingCount: 1,
  pendingAmount: '1000.00',
  failedCount: 0,
  failedAmount: '0.00',
};

const job = (overrides: Partial<FinancialReportExport>): FinancialReportExport => ({
  id: 'job-1',
  reference: 'FR-1001',
  reportType: 'TRANSACTIONS',
  format: 'XLSX',
  status: 'COMPLETED',
  progress: 100,
  period: PERIOD,
  requestedBy: { id: 'admin-1', name: 'Org Admin' },
  requestedAt: '2026-12-04T05:00:00.000Z',
  completedAt: '2026-12-04T05:01:00.000Z',
  expiresAt: '2026-12-11T05:01:00.000Z',
  rowCount: 45,
  fileName: 'financial-transactions-2026-11-05_2026-12-04-FR-1001.xlsx',
  sizeBytes: 2048,
  retryCount: 0,
  error: null,
  downloadAvailable: true,
  canRetry: false,
  ...overrides,
});

function mockServices() {
  const s = financialReportsService;
  vi.spyOn(s, 'fetchOptions').mockResolvedValue(OPTIONS);
  const transactions = vi.spyOn(s, 'fetchTransactions').mockResolvedValue({
    ...CONTEXT,
    columns: [TAX],
    items: [
      {
        paymentId: 'payment-1',
        gatewayTransactionId: 'txn_123',
        student: { id: 'student-1', name: 'Asha Rao' },
        school: { id: SCHOOL, code: 'SCH-1', name: 'Green Hill School' },
        category: null,
        purpose: 'REGISTRATION_FEE',
        paymentMode: 'ONLINE',
        method: 'upi',
        currency: 'INR',
        amount: '1000.00',
        paidAmount: '1000.00',
        refundedAmount: '0.00',
        netAmount: '1000.00',
        status: 'SUCCEEDED',
        transactionDate: '2026-11-05T04:30:00.000Z',
        paidAt: '2026-11-05T04:30:00.000Z',
        lastRefundAt: null,
      },
    ],
    page: { page: 1, pageSize: 25, totalItems: 45, totalPages: 2 },
    totals: {
      count: 45,
      amount: '45000.00',
      paidAmount: '4700.00',
      refundedAmount: '250.00',
      netAmount: '4450.00',
    },
  });
  const summary = vi.spyOn(s, 'fetchSchoolSummary').mockResolvedValue({
    ...CONTEXT,
    columns: [],
    invoices: off('NO_INVOICE_DATA', 'The platform does not issue invoices.'),
    items: [
      {
        school: { id: SCHOOL, code: 'SCH-1', name: 'Green Hill School', isActive: true },
        ...FIGURES,
      },
    ],
    totals: FIGURES,
  });
  const exports = vi.spyOn(s, 'fetchExports').mockResolvedValue([
    job({}),
    job({
      id: 'job-2',
      reference: 'FR-1002',
      status: 'FAILED',
      downloadAvailable: false,
      canRetry: true,
      error: { code: 'GENERATION_FAILED', message: 'The file could not be generated.' },
    }),
    job({ id: 'job-3', reference: 'FR-1003', status: 'EXPIRED', downloadAvailable: false }),
  ]);
  const create = vi
    .spyOn(s, 'createExport')
    .mockResolvedValue(job({ id: 'job-4', reference: 'FR-1004', status: 'QUEUED' }));
  const retry = vi
    .spyOn(s, 'retryExport')
    .mockResolvedValue(job({ id: 'job-2', reference: 'FR-1002', status: 'QUEUED' }));
  const download = vi.spyOn(s, 'downloadExport').mockResolvedValue(new Blob(['x']));
  return { transactions, summary, exports, create, retry, download };
}

function renderPage(url = '/app/organization-admin/financial-reports') {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: [ROLES.ORGANIZATION_ADMIN],
      permissions: ['organization-admin-dashboard:view', 'payments:read', 'reports:read'],
      dashboard: ROLES.ORGANIZATION_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: '/app/organization-admin/financial-reports', element: <FinancialReportsPage /> }],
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

describe('Financial reports page', () => {
  let mocks: ReturnType<typeof mockServices>;
  let createObjectURL: ReturnType<typeof vi.fn<(blob: Blob) => string>>;

  beforeEach(() => {
    mocks = mockServices();
    createObjectURL = vi.fn(() => 'blob:report');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('previews transactions with totals and explains unrecorded columns', async () => {
    renderPage(`/app/organization-admin/financial-reports?schoolId=${SCHOOL}&status=SUCCEEDED`);
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('₹4,700.00')).toBeInTheDocument();
    expect(screen.getByText(/Payments do not record tax/)).toBeInTheDocument();
    expect(screen.getByText(/Exams are not grouped into cycles/)).toBeInTheDocument();
    expect(mocks.transactions).toHaveBeenLastCalledWith(
      { schoolId: SCHOOL, status: 'SUCCEEDED', sort: '-transactionDate', page: 1, pageSize: 25 },
      expect.anything(),
    );
  });

  it('pages and sorts the preview through the URL', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await screen.findByText('Asha Rao');
    await user.click(screen.getByRole('button', { name: /page 2/i }));
    expect(mocks.transactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2 }),
      expect.anything(),
    );
    expect(router.state.location.search).toContain('page=2');
    await user.click(screen.getByRole('button', { name: /Amount/ }));
    expect(router.state.location.search).toMatch(/sort=-?amount/);
    expect(router.state.location.search).not.toContain('page=2');
  });

  it('switches to the school-wise payment summary, labelled as not invoices', async () => {
    const user = userEvent.setup();
    renderPage('/app/organization-admin/financial-reports?status=FAILED');
    await screen.findByText('Asha Rao');
    await user.click(screen.getByRole('button', { name: 'School-wise payment summary' }));
    expect(
      await screen.findByText(/This is a payment summary, not an invoice report/),
    ).toBeInTheDocument();
    expect(mocks.summary).toHaveBeenLastCalledWith({ sort: 'schoolName' }, expect.anything());
    expect(screen.queryByLabelText('Payment status')).not.toBeInTheDocument();
  });

  it('confirms an export and sends one idempotent request with the filters', async () => {
    const user = userEvent.setup();
    renderPage(`/app/organization-admin/financial-reports?from=2026-11-01&to=2026-11-30`);
    await screen.findByText('Asha Rao');
    await user.click(screen.getByRole('button', { name: /Export transactions/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Period: 2026-11-01 to 2026-11-30/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Start export' }));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith({
      reportType: 'TRANSACTIONS',
      format: 'XLSX',
      filters: { from: '2026-11-01', to: '2026-11-30' },
      sort: '-transactionDate',
      confirmed: true,
      requestId: expect.any(String) as string,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists exports with download, retry and expiry', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('The file could not be generated.')).toBeInTheDocument();
    expect(screen.getByText(/The file was deleted/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Download FR-1001' }));
    expect(mocks.download).toHaveBeenCalledWith('job-1');
    expect(createObjectURL).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Retry FR-1002' }));
    expect(mocks.retry).toHaveBeenCalledWith('job-2');
    expect(screen.queryByRole('button', { name: 'Download FR-1003' })).not.toBeInTheDocument();
  });

  it('refreshes the list when a download has expired', async () => {
    const user = userEvent.setup();
    mocks.download.mockRejectedValue(new ApiError('unknown', { status: 410, cause: 'gone' }));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Download FR-1001' }));
    await vi.waitFor(() => {
      expect(mocks.exports.mock.calls.length).toBeGreaterThan(1);
    });
  });
});
