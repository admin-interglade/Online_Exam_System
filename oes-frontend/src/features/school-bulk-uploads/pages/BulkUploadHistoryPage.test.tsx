import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { bulkUploadsService } from '@/services/school-bulk-uploads/bulk-uploads-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type UploadSummary } from '@/types/school-bulk-uploads';

import { rangeIssue, readHistoryQuery, writeHistoryQuery } from '../history-model';
import { BulkUploadHistoryPage } from './BulkUploadHistoryPage';

const PATH = '/app/school/bulk-uploads';

const ITEM: UploadSummary = {
  id: '55555555-5555-4555-8555-555555555555',
  reference: 'BULK-1001',
  fileName: 'class-10.csv',
  fileFormat: 'CSV',
  fileSizeBytes: 2048,
  status: 'COMPLETED_WITH_ERRORS',
  uploadedBy: { id: 'admin-1', name: 'Meera Iyer' },
  uploadedAt: '2026-12-04T06:00:00.000Z',
  completedAt: '2026-12-04T06:02:00.000Z',
  totalRows: 10,
  validRows: 7,
  invalidRows: 2,
  duplicateRows: 1,
  reviewRows: 0,
  createdCount: 7,
  failedCount: 2,
  skippedCount: 1,
  pendingCount: 0,
  parent: null,
  reports: ['results'],
};

function renderPage(url = PATH) {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'School Admin',
      roles: [ROLES.SCHOOL_ADMIN],
      permissions: ['students:read', 'students:manage'],
      dashboard: ROLES.SCHOOL_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: PATH, element: <BulkUploadHistoryPage /> }], {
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

describe('Upload history', () => {
  let fetchHistory: MockInstance<typeof bulkUploadsService.fetchHistory>;

  beforeEach(() => {
    fetchHistory = vi.spyOn(bulkUploadsService, 'fetchHistory').mockResolvedValue({
      items: [ITEM],
      page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists uploads with uploader, counts and status', async () => {
    renderPage();
    const row = (await screen.findByText('BULK-1001')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Meera Iyer');
    expect(row).toHaveTextContent('Completed with errors');
    expect(row).toHaveTextContent('class-10.csv');
  });

  it('applies the status filter to the URL and the request', async () => {
    const router = renderPage();
    await screen.findByText('BULK-1001');
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: /Status/ }));
    await user.click(await screen.findByRole('option', { name: 'Failed' }));
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(router.state.location.search).toBe('?status=FAILED');
    expect(fetchHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'FAILED', page: 1 }),
      expect.anything(),
    );
  });

  it('reads filters from the URL and shows the filtered empty state', async () => {
    fetchHistory.mockResolvedValue({
      items: [],
      page: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
    });
    renderPage(`${PATH}?q=BULK-9&from=2026-12-01&to=2026-12-04`);
    expect(await screen.findByText('No uploads match')).toBeInTheDocument();
    expect(fetchHistory).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'BULK-9', from: '2026-12-01', to: '2026-12-04' }),
      expect.anything(),
    );
  });
});

describe('history query model', () => {
  it('drops unknown values and swaps a reversed range', () => {
    const query = readHistoryQuery(
      new URLSearchParams('status=NOPE&from=2026-12-04&to=2026-12-01&page=-2&schoolId=x'),
    );
    expect(query).toEqual({
      from: '2026-12-01',
      to: '2026-12-04',
      status: null,
      q: '',
      page: 1,
      pageSize: 20,
    });
    expect(writeHistoryQuery(query).toString()).toBe('from=2026-12-01&to=2026-12-04');
  });

  it('needs both ends of a date range', () => {
    expect(rangeIssue({ from: '2026-12-01', to: null, status: null, q: '' })).toMatch(/both/);
    expect(rangeIssue({ from: null, to: null, status: null, q: '' })).toBeUndefined();
  });
});
