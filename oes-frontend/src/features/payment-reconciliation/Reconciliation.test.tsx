import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  parseMismatchesPage,
  parseRunRequestResult,
  parseRunsPage,
  reconciliationService,
} from '@/services/payment-reconciliation/reconciliation-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import { type Mismatch, type Paged, type ReconciliationRun } from '@/types/payment-reconciliation';

import { formatPeriod, humanize, isUnresolved } from './reconciliation-model';

const ORG_ADMIN: SessionUser = {
  id: 'org-1',
  displayName: 'Org Admin',
  roles: ['ORGANIZATION_ADMIN'],
  permissions: ['payments:read', 'payments:refund'],
  dashboard: 'ORGANIZATION_ADMIN',
};

const RUN: ReconciliationRun = {
  id: 'RUN-42',
  executedAt: '2026-12-04T01:00:00Z',
  periodStart: '2026-12-03',
  periodEnd: '2026-12-03',
  status: { known: 'PARTIAL', raw: 'PARTIAL' },
  trigger: 'SCHEDULED',
  totals: { processed: 120, matched: 117, mismatched: 3, missing: 1, unresolved: 2 },
  amountDiscrepancy: { amount: 1180, currency: 'INR' },
  errors: [],
  warnings: ['Settlement file for 3 Dec arrived late'],
};

const OLDER_RUN: ReconciliationRun = {
  ...RUN,
  id: 'RUN-41',
  status: { known: 'SUCCESS', raw: 'SUCCESS' },
  totals: { processed: 98, matched: 98, mismatched: 0, missing: 0, unresolved: 0 },
  amountDiscrepancy: null,
  warnings: [],
};

const MISMATCH: Mismatch = {
  id: 'MM-1',
  type: { known: 'AMOUNT_MISMATCH', raw: 'AMOUNT_MISMATCH' },
  missingFrom: null,
  internalReference: 'PAY-1001',
  gatewayReference: 'pay_GW1001',
  internalAmount: 1180,
  gatewayAmount: 1080,
  currency: 'INR',
  internalStatus: { known: 'SUCCESS', raw: 'SUCCESS' },
  gatewayStatus: 'captured',
  detectedAt: '2026-12-04T01:05:00Z',
  investigationStatus: { known: 'OPEN', raw: 'OPEN' },
  reason: 'Gateway captured a different amount',
  resolutionNotes: null,
};

const RESOLVED_MISSING: Mismatch = {
  ...MISMATCH,
  id: 'MM-2',
  type: { known: 'MISSING_TRANSACTION', raw: 'MISSING_INTERNAL' },
  missingFrom: 'INTERNAL',
  internalReference: null,
  gatewayReference: 'pay_GW2002',
  internalAmount: null,
  internalStatus: null,
  investigationStatus: { known: 'RESOLVED', raw: 'RESOLVED' },
  resolutionNotes: 'Recorded manually after bank confirmation',
};

function paged<T>(items: T[]): Paged<T> {
  return { items, page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 } };
}

function signIn(user: SessionUser = ORG_ADMIN) {
  store.dispatch(sessionEstablished(user));
}

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

describe('Payment reconciliation dashboard', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows runs latest first with the latest summary and unresolved alert', async () => {
    const fetchRuns = vi
      .spyOn(reconciliationService, 'fetchRuns')
      .mockResolvedValue(paged([RUN, OLDER_RUN]));
    await renderAt('/app/payments/reconciliation');

    expect(
      await screen.findByRole('heading', { name: 'Payment reconciliation', level: 1 }),
    ).toBeInTheDocument();
    const latest = await screen.findByRole('region', { name: 'Latest reconciliation' });
    expect(within(latest).getByText('RUN-42')).toBeInTheDocument();
    expect(within(latest).getByText('Partially completed')).toBeInTheDocument();
    expect(within(latest).getByText('120')).toBeInTheDocument();
    expect(within(latest).getByText('₹1,180.00')).toBeInTheDocument();
    expect(within(latest).getByText('Settlement file for 3 Dec arrived late')).toBeInTheDocument();
    expect(screen.getByText('2 unresolved discrepancies')).toBeInTheDocument();

    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('RUN-42');
    expect(rows[1]).toHaveTextContent('RUN-41');
    expect(rows[1]).toHaveTextContent('Completed');
    expect(fetchRuns).toHaveBeenCalledWith({ page: 1, pageSize: 20 }, expect.anything());
    expect(screen.getByRole('button', { name: 'Run Reconciliation' })).toBeEnabled();
  });

  it('shows "Not available" for values the backend did not send', async () => {
    vi.spyOn(reconciliationService, 'fetchRuns').mockResolvedValue(
      paged([
        {
          ...RUN,
          totals: {
            processed: null,
            matched: null,
            mismatched: null,
            missing: null,
            unresolved: null,
          },
          amountDiscrepancy: null,
          warnings: [],
          trigger: null,
        },
      ]),
    );
    await renderAt('/app/payments/reconciliation');
    const latest = await screen.findByRole('region', { name: 'Latest reconciliation' });
    expect(within(latest).getAllByText('Not available').length).toBeGreaterThanOrEqual(7);
    expect(within(latest).queryByText('0')).toBeNull();
    expect(screen.queryByText(/unresolved discrepanc/)).toBeNull();
  });

  it('shows the empty state when there are no runs', async () => {
    vi.spyOn(reconciliationService, 'fetchRuns').mockResolvedValue(paged([]));
    await renderAt('/app/payments/reconciliation');
    expect(await screen.findByText('No reconciliation runs yet')).toBeInTheDocument();
  });

  it('shows a load error with retry', async () => {
    const fetchRuns = vi
      .spyOn(reconciliationService, 'fetchRuns')
      // A 4xx is not retried automatically, so the error state appears at once.
      .mockRejectedValueOnce(new ApiError('validation', { status: 400 }))
      .mockResolvedValue(paged([RUN]));
    const user = userEvent.setup();
    await renderAt('/app/payments/reconciliation');

    expect(await screen.findByText(/reconciliation runs could not be loaded/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(
      await screen.findByRole('region', { name: 'Latest reconciliation' }),
    ).toBeInTheDocument();
    expect(fetchRuns.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('confirms before running, sends one request, and refreshes without claiming completion', async () => {
    const fetchRuns = vi
      .spyOn(reconciliationService, 'fetchRuns')
      .mockResolvedValueOnce(paged([OLDER_RUN]))
      .mockResolvedValue(
        paged([
          { ...RUN, id: 'RUN-43', status: { known: 'IN_PROGRESS', raw: 'RUNNING' } },
          OLDER_RUN,
        ]),
      );
    let resolveRun: (
      value: Awaited<ReturnType<typeof reconciliationService.startRun>>,
    ) => void = () => undefined;
    const startRun = vi.spyOn(reconciliationService, 'startRun').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRun = resolve;
        }),
    );
    const user = userEvent.setup();
    await renderAt('/app/payments/reconciliation');

    await user.click(await screen.findByRole('button', { name: 'Run Reconciliation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run reconciliation now?' });
    expect(startRun).not.toHaveBeenCalled();

    const confirm = within(dialog).getByRole('button', { name: 'Run Reconciliation' });
    await user.click(confirm);
    await user.click(confirm);
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/));

    await act(async () => {
      resolveRun({ run: null, runId: 'RUN-43', status: { known: 'IN_PROGRESS', raw: 'ACCEPTED' } });
      await Promise.resolve();
    });
    expect(await screen.findByText('Reconciliation started')).toBeInTheDocument();
    expect(screen.queryByText('Reconciliation completed')).toBeNull();
    await waitFor(() => {
      expect(fetchRuns.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    const latest = await screen.findByRole('region', { name: 'Latest reconciliation' });
    expect(await within(latest).findByText('In progress')).toBeInTheDocument();
    // While a run is in progress another one can't be started.
    expect(screen.getByRole('button', { name: 'Run Reconciliation' })).toBeDisabled();
  });

  it('cancelling the confirmation sends nothing', async () => {
    vi.spyOn(reconciliationService, 'fetchRuns').mockResolvedValue(paged([OLDER_RUN]));
    const startRun = vi.spyOn(reconciliationService, 'startRun');
    const user = userEvent.setup();
    await renderAt('/app/payments/reconciliation');

    await user.click(await screen.findByRole('button', { name: 'Run Reconciliation' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(startRun).not.toHaveBeenCalled();
  });

  it('explains a rejected run request', async () => {
    vi.spyOn(reconciliationService, 'fetchRuns').mockResolvedValue(paged([OLDER_RUN]));
    vi.spyOn(reconciliationService, 'startRun').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const user = userEvent.setup();
    await renderAt('/app/payments/reconciliation');

    await user.click(await screen.findByRole('button', { name: 'Run Reconciliation' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Run Reconciliation' }));
    expect(await screen.findByText('Reconciliation not started')).toBeInTheDocument();
    expect(screen.getByText(/A reconciliation is already running/)).toBeInTheDocument();
  });

  it('reports a run that finished immediately as the backend said', async () => {
    vi.spyOn(reconciliationService, 'fetchRuns').mockResolvedValue(paged([OLDER_RUN]));
    vi.spyOn(reconciliationService, 'startRun').mockResolvedValue({
      run: null,
      runId: 'RUN-44',
      status: { known: 'FAILED', raw: 'FAILED' },
    });
    const user = userEvent.setup();
    await renderAt('/app/payments/reconciliation');

    await user.click(await screen.findByRole('button', { name: 'Run Reconciliation' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Run Reconciliation' }),
    );
    expect(await screen.findByText('Reconciliation failed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open run RUN-44' })).toHaveAttribute(
      'href',
      '/app/payments/reconciliation/RUN-44',
    );
  });

  it('keeps other roles out of the reconciliation pages', async () => {
    store.dispatch(sessionCleared());
    signIn({
      id: 'pa-1',
      displayName: 'Portal Admin',
      roles: ['PORTAL_ADMIN'],
      permissions: ['payments:read', 'schools:manage'],
      dashboard: 'PORTAL_ADMIN',
    });
    const fetchRuns = vi.spyOn(reconciliationService, 'fetchRuns');
    await renderAt('/app/payments/reconciliation');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(fetchRuns).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Payment reconciliation' })).toBeNull();
  });
});

describe('Reconciliation run page', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn();
    vi.spyOn(reconciliationService, 'fetchRuns').mockResolvedValue(paged([RUN, OLDER_RUN]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists mismatches with their types, statuses and resolution, read-only', async () => {
    const fetchMismatches = vi
      .spyOn(reconciliationService, 'fetchMismatches')
      .mockResolvedValue(paged([MISMATCH, RESOLVED_MISSING]));
    const user = userEvent.setup();
    await renderAt('/app/payments/reconciliation/RUN-42');

    expect(
      await screen.findByRole('heading', { name: 'Reconciliation run RUN-42', level: 1 }),
    ).toBeInTheDocument();
    expect(fetchMismatches).toHaveBeenCalledWith(
      'RUN-42',
      { page: 1, pageSize: 20 },
      expect.anything(),
    );
    const summary = await screen.findByRole('region', { name: 'Run summary' });
    expect(within(summary).getByText('117')).toBeInTheDocument();

    const table = await screen.findByRole('table');
    const [first, second] = within(table).getAllByRole('row').slice(1);
    expect(first).toHaveTextContent('Open');
    expect(first).toHaveTextContent('Amount mismatch');
    expect(first).toHaveTextContent('PAY-1001');
    expect(first).toHaveTextContent('₹1,180.00');
    expect(first).toHaveTextContent('₹1,080.00');
    expect(first).toHaveTextContent('Successful');
    expect(second).toHaveTextContent('Resolved');
    expect(second).toHaveTextContent('Missing transaction');
    expect(second).toHaveTextContent('Not found in OES payment records');
    expect(screen.getByText(/1 unresolved on this page/)).toBeInTheDocument();

    await user.click(
      within(table).getByRole('button', { name: 'Actions for Mismatch pay_GW2002' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'View details' }));
    const drawer = await screen.findByRole('dialog', { name: 'Mismatch details' });
    expect(
      within(drawer).getByText('Recorded manually after bank confirmation'),
    ).toBeInTheDocument();
    // No action exists to change a mismatch from the browser.
    expect(within(drawer).queryByRole('button', { name: /resolve|mark/i })).toBeNull();
  });

  it('says when a run has no mismatches', async () => {
    vi.spyOn(reconciliationService, 'fetchMismatches').mockResolvedValue(paged([]));
    await renderAt('/app/payments/reconciliation/RUN-41');
    expect(await screen.findByText('No mismatches found')).toBeInTheDocument();
  });

  it('shows a permission error from the backend', async () => {
    vi.spyOn(reconciliationService, 'fetchMismatches').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    await renderAt('/app/payments/reconciliation/RUN-42');
    expect(
      await screen.findByText('You do not have permission to view mismatches.'),
    ).toBeInTheDocument();
  });
});

describe('reconciliation parsing', () => {
  it('reads the list convention, keeps order, and drops sensitive fields', () => {
    const result = parseRunsPage({
      data: [
        {
          id: 'RUN-2',
          status: 'COMPLETED',
          executedAt: '2026-12-04T01:00:00Z',
          totals: { processed: 5, matched: 5, mismatched: 0 },
          webhookSecret: 'whsec_x',
        },
        { runId: 'RUN-1', status: 'SOMETHING_NEW' },
      ],
      meta: { pagination: { page: 1, pageSize: 20, totalItems: 2, totalPages: 1 } },
    });
    expect(result.items.map((run) => run.id)).toEqual(['RUN-2', 'RUN-1']);
    expect(result.items[0]?.status).toEqual({ known: 'SUCCESS', raw: 'COMPLETED' });
    expect(result.items[0]?.totals.missing).toBeNull();
    expect(result.items[1]?.status).toEqual({ known: null, raw: 'SOMETHING_NEW' });
    expect(JSON.stringify(result)).not.toContain('whsec_x');
    expect(result.page?.totalItems).toBe(2);
  });

  it('reads the paged-object form and rejects items without an id or status', () => {
    expect(
      parseMismatchesPage({
        data: { items: [{ id: 'M1', type: 'SETTLEMENT_DISCREPANCY' }], page: null },
      }).items[0]?.type.known,
    ).toBe('SETTLEMENT_MISMATCH');
    expect(() => parseRunsPage({ data: [{ id: 'RUN-1' }] })).toThrow(ApiError);
    expect(() => parseMismatchesPage({ data: [{ type: 'DUPLICATE' }] })).toThrow(ApiError);
  });

  it('reads PENDING, SUCCESS, FAILED and REFUNDED payment statuses', () => {
    const { items } = parseMismatchesPage({
      data: ['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED'].map((status, index) => ({
        id: `M${String(index)}`,
        type: 'STATUS_MISMATCH',
        internalStatus: status,
      })),
    });
    expect(items.map((item) => item.internalStatus?.known)).toEqual([
      'PENDING',
      'SUCCESS',
      'FAILED',
      'REFUNDED',
    ]);
  });

  it('never treats an accepted run request as finished', () => {
    const accepted = parseRunRequestResult({ data: { runId: 'RUN-9', status: 'ACCEPTED' } });
    expect(accepted.runId).toBe('RUN-9');
    expect(accepted.status).toEqual({ known: 'IN_PROGRESS', raw: 'ACCEPTED' });
    expect(accepted.run?.totals.processed ?? null).toBeNull();
    expect(parseRunRequestResult({}).status).toBeNull();
  });

  it('formats periods and codes for display only', () => {
    expect(formatPeriod('2026-12-03', '2026-12-03', 'en-GB')).toBe('3 Dec 2026 – 3 Dec 2026');
    expect(formatPeriod(null, null)).toBe('Not available');
    expect(humanize('UNDER_REVIEW')).toBe('Under review');
    expect(isUnresolved({ ...MISMATCH, investigationStatus: null })).toBe(true);
    expect(isUnresolved(RESOLVED_MISSING)).toBe(false);
  });
});
