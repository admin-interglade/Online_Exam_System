import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { uploadPolling } from '@/hooks/use-bulk-upload-queries';
import { ApiError } from '@/services/api/api-error';
import { bulkUploadsService } from '@/services/school-bulk-uploads/bulk-uploads-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type UploadDetail, type UploadOptions } from '@/types/school-bulk-uploads';

import { BulkUploadDetailsPage } from './BulkUploadDetailsPage';
import { BulkUploadPage } from './BulkUploadPage';

const UPLOAD_ID = '55555555-5555-4555-8555-555555555555';

const OPTIONS: UploadOptions = {
  maxRows: 5000,
  maxFileBytes: 5 * 1_048_576,
  formats: ['XLSX', 'CSV'],
  columns: [
    {
      field: 'name',
      header: 'Student Name',
      required: true,
      description: 'Full name',
      example: 'Rahul Sharma',
    },
  ],
  confirmWithinHours: 72,
  retentionDays: 90,
  duplicatePolicy: 'SKIP',
};

const upload = (overrides: Partial<UploadDetail>): UploadDetail => ({
  id: UPLOAD_ID,
  reference: 'BULK-1001',
  fileName: 'class-10.csv',
  fileFormat: 'CSV',
  fileSizeBytes: 2048,
  status: 'READY',
  uploadedBy: { id: 'admin-1', name: 'School Admin' },
  uploadedAt: '2026-12-04T06:00:00.000Z',
  completedAt: null,
  totalRows: 10,
  validRows: 7,
  invalidRows: 2,
  duplicateRows: 1,
  reviewRows: 0,
  createdCount: 0,
  failedCount: 0,
  skippedCount: 0,
  pendingCount: 0,
  parent: null,
  reports: ['validation-errors', 'results'],
  ignoredColumns: ['Roll Number'],
  validatedAt: '2026-12-04T06:00:00.000Z',
  confirmedAt: null,
  startedAt: null,
  cancelledAt: null,
  confirmBefore: '2026-12-07T06:00:00.000Z',
  duplicatePolicy: 'SKIP',
  errorMessage: null,
  notifications: { sent: 0, failed: 0, pending: 0 },
  retries: [],
  sameFileAs: null,
  allowedActions: ['CONFIRM', 'CANCEL'],
  parentFailedRows: null,
  ...overrides,
});

const READY = upload({});
const QUEUED = upload({
  status: 'QUEUED',
  confirmedAt: '2026-12-04T06:01:00.000Z',
  pendingCount: 7,
  failedCount: 2,
  skippedCount: 1,
  allowedActions: [],
});
const PROCESSING = upload({ ...QUEUED, status: 'PROCESSING', createdCount: 3, pendingCount: 4 });
const DONE = upload({
  ...QUEUED,
  status: 'COMPLETED_WITH_ERRORS',
  createdCount: 7,
  pendingCount: 0,
  completedAt: '2026-12-04T06:02:00.000Z',
  notifications: { sent: 7, failed: 0, pending: 0 },
  reports: ['validation-errors', 'results', 'failed-rows'],
  allowedActions: ['RETRY_FAILED'],
});

function renderAt(url: string) {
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
  const router = createMemoryRouter(
    [
      { path: '/app/school/bulk-uploads', element: <p>History</p> },
      { path: '/app/school/bulk-uploads/new', element: <BulkUploadPage /> },
      { path: '/app/school/bulk-uploads/:uploadId', element: <BulkUploadDetailsPage /> },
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

const csvFile = (name = 'class-10.csv') =>
  new File(['Student Name\nAsha'], name, { type: 'text/csv' });

describe('Bulk student upload flow', () => {
  let uploadSpy: MockInstance<typeof bulkUploadsService.upload>;
  let fetchUpload: MockInstance<typeof bulkUploadsService.fetchUpload>;

  beforeEach(() => {
    uploadPolling.intervalMs = 20;
    vi.spyOn(bulkUploadsService, 'fetchOptions').mockResolvedValue(OPTIONS);
    vi.spyOn(bulkUploadsService, 'fetchRows').mockResolvedValue({
      items: [
        {
          rowNumber: 4,
          originalRow: null,
          studentName: 'Bad Date',
          email: 'bad@example.com',
          mobile: '+919876543210',
          grade: '10',
          validationStatus: 'INVALID',
          processingStatus: null,
          categoryName: null,
          studentId: null,
          issues: [
            {
              field: 'dateOfBirth',
              code: 'INVALID_DATE',
              message: 'Date of Birth: use YYYY-MM-DD.',
              severity: 'ERROR',
            },
          ],
        },
      ],
      page: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
    });
    uploadSpy = vi.spyOn(bulkUploadsService, 'upload');
    fetchUpload = vi.spyOn(bulkUploadsService, 'fetchUpload');
  });

  afterEach(() => {
    uploadPolling.intervalMs = 3000;
    vi.restoreAllMocks();
  });

  it('refuses a wrong file type before sending it', async () => {
    renderAt('/app/school/bulk-uploads/new');
    await screen.findByText('2. Upload the completed file');
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByTestId('bulk-upload-file'), csvFile('students.xls'));
    expect(await screen.findByText('The file was not accepted')).toBeInTheDocument();
    expect(uploadSpy).not.toHaveBeenCalled();
  });

  it('explains a file the backend rejects, with the missing columns', async () => {
    uploadSpy.mockRejectedValue(
      new ApiError('validation', {
        code: 'BULK_UPLOAD_INVALID_FILE',
        fieldErrors: [
          { field: 'file', issue: 'MISSING_COLUMNS' },
          { field: 'file.columns', issue: 'Date of Birth' },
        ],
      }),
    );
    renderAt('/app/school/bulk-uploads/new');
    await screen.findByText('2. Upload the completed file');
    const user = userEvent.setup();
    await user.upload(screen.getByTestId('bulk-upload-file'), csvFile());
    expect(await screen.findByText(/Some required columns are missing/)).toBeInTheDocument();
    expect(screen.getByText(/Missing or repeated: Date of Birth/)).toBeInTheDocument();
  });

  it('uploads, previews, confirms and follows the processing to the end', async () => {
    uploadSpy.mockResolvedValue(READY);
    fetchUpload
      .mockResolvedValueOnce(READY)
      .mockResolvedValueOnce(PROCESSING)
      .mockResolvedValue(DONE);
    const confirm = vi
      .spyOn(bulkUploadsService, 'confirm')
      .mockResolvedValue({ upload: QUEUED, alreadyConfirmed: false });

    const router = renderAt('/app/school/bulk-uploads/new');
    await screen.findByText('2. Upload the completed file');
    const user = userEvent.setup();
    await user.upload(screen.getByTestId('bulk-upload-file'), csvFile());
    expect(uploadSpy).toHaveBeenCalledWith(expect.any(File), null);

    // The preview: counts, ignored columns, row issues; nothing registered yet.
    expect(await screen.findByText('Confirm registration')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/app/school/bulk-uploads/${UPLOAD_ID}`);
    expect(screen.getByText('Ready to register').closest('div')).toHaveTextContent('7');
    expect(screen.getByText(/Roll Number/)).toBeInTheDocument();
    expect(await screen.findByText('Date of Birth: use YYYY-MM-DD.')).toBeInTheDocument();

    const registerButton = screen.getByRole('button', { name: 'Register 7 students' });
    expect(registerButton).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /I have checked the preview/ }));
    await user.click(registerButton);
    expect(confirm).toHaveBeenCalledWith(UPLOAD_ID);

    // Polls while queued/processing, then shows the final counts and stops.
    expect(await screen.findByText('Done, with some problems')).toBeInTheDocument();
    const stats = screen.getByText('Registered').closest('div') as HTMLElement;
    expect(within(stats).getByText('7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry failed rows' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Download Failed rows to fix as XLSX' }),
    ).toBeInTheDocument();
    const calls = fetchUpload.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetchUpload.mock.calls.length).toBe(calls);

    await user.click(screen.getByRole('button', { name: 'Retry failed rows' }));
    expect(router.state.location.search).toBe(`?retryOf=${UPLOAD_ID}`);
  });

  it('sends a corrected file linked to the upload being retried', async () => {
    fetchUpload.mockResolvedValue(DONE);
    uploadSpy.mockResolvedValue(upload({ id: '66666666-6666-4666-8666-666666666666' }));
    renderAt(`/app/school/bulk-uploads/new?retryOf=${UPLOAD_ID}`);
    expect(await screen.findByText(/which has 3 failed or skipped rows/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.upload(screen.getByTestId('bulk-upload-file'), csvFile('fixed.csv'));
    expect(uploadSpy).toHaveBeenCalledWith(expect.any(File), UPLOAD_ID);
  });
});
