import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { parseCommitOutcome, parseUploadRows } from './bulk-upload-parsers';
import { historyParams } from './bulk-uploads-service';

const DETAIL = {
  id: '55555555-5555-4555-8555-555555555555',
  reference: 'BULK-1001',
  fileName: 'class-10.csv',
  fileFormat: 'CSV',
  fileSizeBytes: 2048,
  status: 'QUEUED',
  uploadedBy: { id: null, name: null },
  uploadedAt: '2026-12-04T06:00:00.000Z',
  completedAt: null,
  totalRows: 10,
  validRows: 7,
  invalidRows: 2,
  duplicateRows: 1,
  reviewRows: 0,
  createdCount: 0,
  failedCount: 2,
  skippedCount: 1,
  pendingCount: 7,
  parent: null,
  reports: ['validation-errors'],
  ignoredColumns: [],
  validatedAt: '2026-12-04T06:00:00.000Z',
  confirmedAt: '2026-12-04T06:01:00.000Z',
  startedAt: null,
  cancelledAt: null,
  confirmBefore: null,
  duplicatePolicy: 'SKIP',
  errorMessage: null,
  notifications: { sent: 0, failed: 0, pending: 0 },
  retries: [],
  sameFileAs: null,
  allowedActions: [],
  parentFailedRows: null,
};

describe('bulk upload parsers', () => {
  it('reads a confirmation result', () => {
    const outcome = parseCommitOutcome({ data: { upload: DETAIL, alreadyConfirmed: true } });
    expect(outcome.alreadyConfirmed).toBe(true);
    expect(outcome.upload).toMatchObject({ status: 'QUEUED', pendingCount: 7 });
  });

  it('rejects a negative count instead of showing it', () => {
    expect(() =>
      parseCommitOutcome({
        data: { upload: { ...DETAIL, createdCount: -1 }, alreadyConfirmed: false },
      }),
    ).toThrow(ApiError);
  });

  it('reads rows with their issues and original row numbers', () => {
    const rows = parseUploadRows({
      data: {
        items: [
          {
            rowNumber: 2,
            originalRow: 14,
            studentName: null,
            email: null,
            mobile: null,
            grade: null,
            validationStatus: 'INVALID',
            processingStatus: 'FAILED',
            categoryName: null,
            studentId: null,
            issues: [
              { field: 'name', code: 'REQUIRED', message: 'Enter a name.', severity: 'ERROR' },
            ],
          },
        ],
        page: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
      },
    });
    expect(rows.items[0]).toMatchObject({ originalRow: 14, processingStatus: 'FAILED' });
    expect(rows.items[0]?.issues[0]?.severity).toBe('ERROR');
  });
});

describe('history parameters', () => {
  it('sends a date range only when complete', () => {
    expect(
      historyParams({
        from: '2026-12-01',
        to: null,
        status: 'FAILED',
        q: '',
        page: 1,
        pageSize: 20,
      }),
    ).toEqual({ status: 'FAILED', page: 1, pageSize: 20 });
  });
});
