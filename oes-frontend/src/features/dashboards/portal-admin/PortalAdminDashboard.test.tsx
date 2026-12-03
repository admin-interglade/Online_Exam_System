import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { adminDashboardService } from '@/services/admin-dashboard/admin-dashboard-service';
import { ApiError } from '@/services/api/api-error';
import {
  type DashboardOverview,
  type PaymentsSummary,
  type RegistrationsSummary,
} from '@/types/admin-dashboard';

import { PortalAdminDashboard } from './PortalAdminDashboard';

const TODAY = { from: '2026-12-03', to: '2026-12-03' };
const WEEK = { from: '2026-11-30', to: '2026-12-03' };
const AT = '2026-12-03T06:00:00.000Z';
const on = { available: true, reason: null, supportsDateRange: false };
const off = { available: false, reason: 'NOT_IMPLEMENTED', supportsDateRange: false };

const OVERVIEW: DashboardOverview = {
  generatedAt: AT,
  timeZone: 'Asia/Kolkata',
  today: TODAY,
  currentWeek: WEEK,
  maxRangeDays: 366,
  widgets: {
    students: on,
    registrations: { ...on, supportsDateRange: true },
    payments: { ...on, supportsDateRange: true },
    exams: on,
    proctoring: on,
    bulkUploads: off,
    systemAlerts: off,
  },
};

function registrations(range: { from: string; to: string }): RegistrationsSummary {
  return {
    generatedAt: AT,
    timeZone: 'Asia/Kolkata',
    today: TODAY,
    currentWeek: WEEK,
    range,
    studentRegistrations: { today: 2, currentWeek: 9, inRange: 9 },
    examRegistrations: { today: 1, currentWeek: 4, inRange: 4, inRangeByStatus: [] },
    daily: [{ date: range.from, studentRegistrations: 2, examRegistrations: 1 }],
  };
}

const PAYMENTS: PaymentsSummary = {
  generatedAt: AT,
  timeZone: 'Asia/Kolkata',
  range: WEEK,
  total: 3,
  byStatus: [{ status: 'SUCCEEDED', group: 'PAID', count: 3, amounts: [] }],
  byGroup: [{ group: 'PAID', statuses: ['SUCCEEDED'], count: 3, amounts: [] }],
};

function renderDashboard(url = '/app/portal-admin') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: '/app/portal-admin', element: <PortalAdminDashboard /> }],
    {
      initialEntries: [url],
    },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const section = (name: RegExp) =>
  screen.getByRole('heading', { name }).closest('section') as HTMLElement;

describe('Portal Admin dashboard', () => {
  let fetchRegistrations: MockInstance<typeof adminDashboardService.fetchRegistrations>;

  beforeEach(() => {
    vi.spyOn(adminDashboardService, 'fetchOverview').mockResolvedValue(OVERVIEW);
    vi.spyOn(adminDashboardService, 'fetchStudents').mockResolvedValue({
      generatedAt: AT,
      schools: { total: 0, active: 0 },
      students: { total: 0, pendingCategoryReview: 0, atUnlistedSchool: 0, byAccountStatus: [] },
      byCategory: [],
      bySchool: { items: [], remainingSchools: 0, remainingStudents: 0 },
    });
    fetchRegistrations = vi
      .spyOn(adminDashboardService, 'fetchRegistrations')
      .mockImplementation((range) => Promise.resolve(registrations(range ?? WEEK)));
    vi.spyOn(adminDashboardService, 'fetchExams').mockResolvedValue({
      generatedAt: AT,
      live: { total: 0, items: [] },
      upcoming: { total: 0, items: [] },
    });
    vi.spyOn(adminDashboardService, 'fetchProctoring').mockResolvedValue({
      generatedAt: AT,
      pendingReview: 4,
      attemptsAffected: 2,
      examsAffected: 1,
      oldestPendingAt: AT,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a failed widget with a retry, without zeros, while the others load', async () => {
    const payments = vi
      .spyOn(adminDashboardService, 'fetchPayments')
      .mockRejectedValueOnce(new ApiError('server'))
      .mockResolvedValueOnce(PAYMENTS);
    const user = userEvent.setup();
    renderDashboard();

    expect(await screen.findByText('Payments could not be loaded')).toBeInTheDocument();
    const paymentsCard = section(/^Payments$/);
    expect(within(paymentsCard).queryByText('0')).not.toBeInTheDocument();
    expect(within(paymentsCard).queryByText('Paid')).not.toBeInTheDocument();

    // The other widgets are unaffected.
    expect(await within(section(/Proctoring review queue/)).findByText('4')).toBeInTheDocument();
    expect(screen.getByText('No live or upcoming exams')).toBeInTheDocument();
    expect(screen.getByText('No schools or students yet')).toBeInTheDocument();
    expect(within(section(/Bulk uploads/)).getByText('Not available yet')).toBeInTheDocument();
    expect(within(section(/System alerts/)).getByText('Not available yet')).toBeInTheDocument();

    await user.click(within(paymentsCard).getByRole('button', { name: 'Try again' }));
    expect(await within(section(/^Payments$/)).findByText('Paid')).toBeInTheDocument();
    expect(payments).toHaveBeenCalledTimes(2);
  });

  it('applies quick periods to the date-based widgets and keeps them in the URL', async () => {
    const fetchPayments = vi
      .spyOn(adminDashboardService, 'fetchPayments')
      .mockResolvedValue(PAYMENTS);
    const user = userEvent.setup();
    const router = renderDashboard();

    await screen.findByRole('group', { name: 'Reporting period' });
    expect(fetchRegistrations).toHaveBeenLastCalledWith(null, expect.anything());

    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(router.state.location.search).toBe('?from=2026-12-03&to=2026-12-03');
    expect(fetchRegistrations).toHaveBeenLastCalledWith(TODAY, expect.anything());
    expect(fetchPayments).toHaveBeenLastCalledWith(TODAY, expect.anything());
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');

    // Back to the default week: the URL is cleared and the cached week is reused.
    const calls = fetchRegistrations.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'This week' }));
    expect(router.state.location.search).toBe('');
    expect(fetchRegistrations.mock.calls.length).toBe(calls);
  });

  it('opens a custom range from the URL and refuses to apply an incomplete one', async () => {
    const fetchPayments = vi
      .spyOn(adminDashboardService, 'fetchPayments')
      .mockResolvedValue(PAYMENTS);
    const user = userEvent.setup();
    renderDashboard('/app/portal-admin?from=2026-12-02&to=2026-12-03');

    const filter = await screen.findByRole('group', { name: 'Reporting period' });
    expect(within(filter).getByRole('button', { name: 'Custom range' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(fetchPayments).toHaveBeenLastCalledWith(
      { from: '2026-12-02', to: '2026-12-03' },
      expect.anything(),
    );
    const end = within(filter).getByLabelText(/End date/);
    await user.clear(end);
    await user.tab();
    await user.click(within(filter).getByRole('button', { name: 'Apply' }));
    expect(await within(filter).findByText('Choose a start and an end date.')).toBeInTheDocument();
  });
});
