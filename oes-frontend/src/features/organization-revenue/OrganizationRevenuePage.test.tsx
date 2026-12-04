import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { organizationRevenueService } from '@/services/organization-revenue/organization-revenue-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type Breakdown, type RevenueOptions } from '@/types/organization-revenue';

import { OrganizationRevenuePage } from './OrganizationRevenuePage';

const SCHOOL = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '22222222-2222-4222-8222-222222222222';
const PERIOD = { from: '2026-11-05', to: '2026-12-04' };
const CONTEXT = {
  currency: 'INR',
  period: PERIOD,
  purpose: 'REGISTRATION_FEE' as const,
  timeZone: 'Asia/Kolkata',
};
const off = (reason: string, message: string) => ({ available: false as const, reason, message });

const OPTIONS: RevenueOptions = {
  timeZone: 'Asia/Kolkata',
  today: '2026-12-04',
  defaultPeriod: PERIOD,
  maxRangeDays: 366,
  defaultCurrency: 'INR',
  currencies: ['INR'],
  purposes: ['REGISTRATION_FEE', 'EXAM_FEE', 'ALL'],
  defaultPurpose: 'REGISTRATION_FEE',
  statuses: [
    'CREATED',
    'PENDING',
    'SUCCEEDED',
    'FAILED',
    'CANCELLED',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
  ],
  methods: ['card', 'upi'],
  trendPeriods: ['day', 'week', 'month'],
  schools: [{ id: SCHOOL, name: 'Green Hill School', isActive: true }],
  categories: [{ id: CATEGORY, name: 'Juniors', isActive: true }],
  widgets: {
    taxes: off('NO_TAX_DATA', 'Payments do not record tax.'),
    discounts: off('NO_DISCOUNT_DATA', 'Payments do not record discounts or coupons.'),
    reconciliation: off('NO_SETTLEMENT_DATA', 'No gateway settlement reports are imported.'),
  },
  filters: {
    examCycle: off('NO_EXAM_CYCLES', 'Exams are not grouped into cycles.'),
    paymentMode: off('NO_OFFLINE_PAYMENTS', 'Offline payments are not recorded.'),
    payerType: off('NO_SPONSOR_DATA', 'School-sponsored payments are not recorded.'),
  },
};

const ROW: Breakdown = {
  gross: '3700.00',
  collectedCount: 4,
  refunds: '200.00',
  refundCount: 1,
  net: '3500.00',
  pendingAmount: '2000.00',
  pendingCount: 2,
  failedAmount: '0.00',
  failedCount: 0,
};

function mockServices() {
  const s = organizationRevenueService;
  vi.spyOn(s, 'fetchOptions').mockResolvedValue(OPTIONS);
  const summary = vi.spyOn(s, 'fetchSummary').mockResolvedValue({
    ...CONTEXT,
    gross: '4700.00',
    collectedCount: 5,
    refunds: '300.00',
    refundCount: 2,
    net: '4400.00',
    taxes: off('NO_TAX_DATA', 'Payments do not record tax.'),
    undatedRefunds: { count: 1, amount: '50.00' },
  });
  const trends = vi.spyOn(s, 'fetchTrends').mockResolvedValue({
    ...CONTEXT,
    groupBy: 'day',
    examCycle: off('NO_EXAM_CYCLES', 'Exams are not grouped into cycles.'),
    points: [
      {
        key: '2026-11-05',
        from: '2026-11-05',
        to: '2026-11-05',
        gross: '1000.00',
        collectedCount: 1,
        refunds: '0.00',
        refundCount: 0,
        net: '1000.00',
      },
    ],
  });
  vi.spyOn(s, 'fetchBySchool').mockResolvedValue({
    ...CONTEXT,
    items: [{ school: { id: SCHOOL, name: 'Green Hill School', isActive: true }, ...ROW }],
  });
  vi.spyOn(s, 'fetchByCategory').mockResolvedValue({
    ...CONTEXT,
    discounts: off('NO_DISCOUNT_DATA', 'Payments do not record discounts or coupons.'),
    items: [
      { category: { id: CATEGORY, name: 'Juniors', isActive: true }, paymentCount: 6, ...ROW },
    ],
  });
  vi.spyOn(s, 'fetchByPaymentMode').mockResolvedValue({
    ...CONTEXT,
    modes: {
      ONLINE: { paymentCount: 9, ...ROW },
      OFFLINE: off('NO_OFFLINE_PAYMENTS', 'Offline payments are not recorded.'),
    },
    payerTypes: {
      INDIVIDUAL: { paymentCount: 9, ...ROW },
      SCHOOL_SPONSORED: off('NO_SPONSOR_DATA', 'School-sponsored payments are not recorded.'),
    },
    methods: [{ method: 'upi', paymentCount: 5, ...ROW }],
  });
  vi.spyOn(s, 'fetchPaymentStatus').mockResolvedValue({
    ...CONTEXT,
    statuses: [
      {
        status: 'SUCCEEDED',
        group: 'COLLECTED',
        count: 2,
        amount: '1700.00',
        refundedAmount: '0.00',
      },
    ],
    groups: [
      { group: 'COLLECTED', count: 5, amount: '4700.00' },
      { group: 'PENDING', count: 2, amount: '2000.00' },
      { group: 'FAILED', count: 2, amount: '2000.00' },
    ],
    reversals: off('NO_REVERSAL_DATA', 'Reversals are not recorded.'),
  });
  vi.spyOn(s, 'fetchDiscounts').mockResolvedValue({
    ...CONTEXT,
    discounts: off('NO_DISCOUNT_DATA', 'Payments do not record discounts or coupons.'),
    coupons: off('NO_DISCOUNT_DATA', 'Payments do not record discounts or coupons.'),
  });
  const transactions = vi.spyOn(s, 'fetchTransactions').mockResolvedValue({
    ...CONTEXT,
    items: [
      {
        paymentId: 'payment-1',
        gatewayTransactionId: 'txn_123',
        gatewayOrderId: null,
        student: { id: 'student-1', name: 'Asha Rao' },
        school: { id: SCHOOL, name: 'Green Hill School' },
        category: { id: CATEGORY, name: 'Juniors' },
        purpose: 'REGISTRATION_FEE',
        method: 'upi',
        currency: 'INR',
        amount: '1000.00',
        paidAmount: '1000.00',
        refundedAmount: '0.00',
        netAmount: '1000.00',
        status: 'SUCCEEDED',
        statusGroup: 'COLLECTED',
        transactionDate: '2026-11-05T04:30:00.000Z',
        paidAt: '2026-11-05T04:30:00.000Z',
        lastRefundAt: null,
      },
    ],
    page: { page: 1, pageSize: 20, totalItems: 45, totalPages: 3 },
    totals: {
      count: 45,
      amount: '45000.00',
      paidAmount: '4700.00',
      refundedAmount: '250.00',
      netAmount: '4450.00',
    },
  });
  vi.spyOn(s, 'fetchReconciliation').mockResolvedValue({
    ...CONTEXT,
    status: 'NOT_AVAILABLE',
    reconciliation: off('NO_SETTLEMENT_DATA', 'No gateway settlement reports are imported.'),
    internal: {
      successfulCount: 5,
      collectedAmount: '4700.00',
      refundCount: 2,
      refundAmount: '300.00',
    },
  });
  return { summary, trends, transactions };
}

function renderPage(url = '/app/organization-admin/revenue') {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: [ROLES.ORGANIZATION_ADMIN],
      permissions: ['organization-admin-dashboard:view', 'payments:read'],
      dashboard: ROLES.ORGANIZATION_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: '/app/organization-admin/revenue', element: <OrganizationRevenuePage /> }],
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

describe('Organization revenue dashboard', () => {
  let mocks: ReturnType<typeof mockServices>;

  beforeEach(() => {
    mocks = mockServices();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows revenue figures and marks unrecorded figures as not available', async () => {
    renderPage();
    const summary = await screen.findByRole('heading', { name: /Revenue summary/ });
    const card = summary.closest('section') as HTMLElement;
    expect(await within(card).findByText('₹4,700.00')).toBeInTheDocument();
    expect(within(card).getByText('₹4,400.00')).toBeInTheDocument();
    expect(within(card).getByText(/Taxes collected/)).toBeInTheDocument();
    expect(within(card).getByText(/Refunds without a refund record/)).toBeInTheDocument();

    const schools = section(/Revenue by school/);
    const link = await within(schools).findByRole('link', { name: 'Green Hill School' });
    expect(link).toHaveAttribute(
      'href',
      `/app/organization-admin/schools/${SCHOOL}?from=2026-11-05&to=2026-12-04`,
    );
    expect(
      await within(section(/Payment mode and payer/)).findAllByText(/School-sponsored payments/),
    ).not.toHaveLength(0);
    expect(
      await within(section(/Discounts and coupons/)).findAllByText(/not available/),
    ).not.toHaveLength(0);
    const reconciliation = section(/Gateway reconciliation/);
    expect(await within(reconciliation).findByText('Not imported')).toBeInTheDocument();
    expect(await within(section(/Transactions/)).findByText('Asha Rao')).toBeInTheDocument();
  });

  it('sends the URL filters to every widget and switches trend grouping', async () => {
    const user = userEvent.setup();
    renderPage(`/app/organization-admin/revenue?from=2026-11-01&to=2026-11-30&schoolId=${SCHOOL}`);
    await screen.findAllByText('₹4,700.00');
    expect(mocks.summary).toHaveBeenLastCalledWith(
      { from: '2026-11-01', to: '2026-11-30', schoolId: SCHOOL },
      expect.anything(),
    );
    const trends = section(/Revenue trend/);
    await user.click(within(trends).getByRole('button', { name: 'Week' }));
    expect(mocks.trends).toHaveBeenLastCalledWith(
      expect.objectContaining({ period: 'week', schoolId: SCHOOL }),
      expect.anything(),
    );
    expect(within(trends).getByRole('button', { name: 'Exam cycle' })).toBeDisabled();
  });

  it('pages the transactions and keeps other widgets working when one fails', async () => {
    const user = userEvent.setup();
    mocks.summary.mockRejectedValue(new ApiError('server', { cause: 'boom' }));
    renderPage();
    expect(await screen.findByText(/Revenue summary could not be loaded/)).toBeInTheDocument();
    const transactions = section(/Transactions/);
    expect(await within(transactions).findByText('Asha Rao')).toBeInTheDocument();
    await user.click(within(transactions).getByRole('button', { name: /page 2/i }));
    expect(mocks.transactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, pageSize: 20, sort: '-transactionDate' }),
      expect.anything(),
    );
  });

  it('rejects an incomplete period before making a request', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('₹4,700.00');
    const calls = mocks.summary.mock.calls.length;
    const from = screen.getByLabelText('From');
    await user.type(from, '11/01/2026');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText(/Choose both a start and an end date/)).toBeInTheDocument();
    expect(mocks.summary.mock.calls.length).toBe(calls);
  });
});
