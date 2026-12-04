import { http } from '@/services/api/api-client';
import { BULK_UPLOAD_ENDPOINTS } from '@/services/endpoints';
import {
  type BulkReportType,
  type CommitOutcome,
  type DownloadFormat,
  type RowFilter,
  type UploadDetail,
  type UploadHistoryQuery,
  type UploadOptions,
  type UploadPage,
  type UploadRowPage,
} from '@/types/school-bulk-uploads';

import {
  parseCommitOutcome,
  parseUpload,
  parseUploadOptions,
  parseUploadPage,
  parseUploadRows,
} from './bulk-upload-parsers';

/** Content types the backend reads as a raw file body; anything else goes as octet-stream. */
const SENDABLE_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
]);

/** Parsing and validating thousands of rows takes longer than an ordinary request. */
const UPLOAD_TIMEOUT_MS = 120_000;

export function historyParams(query: UploadHistoryQuery): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, pageSize: query.pageSize };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.status) params.status = query.status;
  if (query.from && query.to) {
    params.from = query.from;
    params.to = query.to;
  }
  return params;
}

export interface RowsQuery {
  status: RowFilter | null;
  page: number;
  pageSize: number;
}

export const BULK_UPLOAD_QUERY_KEYS = {
  all: ['bulk-uploads'] as const,
  options: () => [...BULK_UPLOAD_QUERY_KEYS.all, 'options'] as const,
  history: (query: UploadHistoryQuery) =>
    [...BULK_UPLOAD_QUERY_KEYS.all, 'history', query] as const,
  upload: (id: string) => [...BULK_UPLOAD_QUERY_KEYS.all, 'upload', id] as const,
  rows: (id: string, query: RowsQuery) =>
    [...BULK_UPLOAD_QUERY_KEYS.all, 'upload', id, 'rows', query] as const,
};

/** Bulk student registration API (School Admin). Every call throws ApiError on failure. */
export const bulkUploadsService = {
  async fetchOptions(signal?: AbortSignal): Promise<UploadOptions> {
    return parseUploadOptions(await http.get<unknown>(BULK_UPLOAD_ENDPOINTS.options, { signal }));
  },
  async downloadTemplate(format: DownloadFormat): Promise<Blob> {
    return http.get<Blob>(BULK_UPLOAD_ENDPOINTS.template, {
      params: { format },
      responseType: 'blob',
    });
  },
  async fetchHistory(query: UploadHistoryQuery, signal?: AbortSignal): Promise<UploadPage> {
    return parseUploadPage(
      await http.get<unknown>(BULK_UPLOAD_ENDPOINTS.uploads, {
        signal,
        params: historyParams(query),
      }),
    );
  },
  /** Sends the raw file; the backend validates every row and returns the preview. */
  async upload(file: File, parentUploadId?: string | null): Promise<UploadDetail> {
    return parseUpload(
      await http.post<unknown>(BULK_UPLOAD_ENDPOINTS.uploads, file, {
        params: { fileName: file.name, ...(parentUploadId ? { parentUploadId } : {}) },
        headers: {
          'Content-Type': SENDABLE_TYPES.has(file.type) ? file.type : 'application/octet-stream',
        },
        timeout: UPLOAD_TIMEOUT_MS,
      }),
    );
  },
  async fetchUpload(id: string, signal?: AbortSignal): Promise<UploadDetail> {
    return parseUpload(await http.get<unknown>(BULK_UPLOAD_ENDPOINTS.upload(id), { signal }));
  },
  async fetchRows(id: string, query: RowsQuery, signal?: AbortSignal): Promise<UploadRowPage> {
    return parseUploadRows(
      await http.get<unknown>(BULK_UPLOAD_ENDPOINTS.rows(id), {
        signal,
        params: {
          page: query.page,
          pageSize: query.pageSize,
          ...(query.status ? { status: query.status } : {}),
        },
      }),
    );
  },
  async confirm(id: string): Promise<CommitOutcome> {
    return parseCommitOutcome(
      await http.post<unknown>(BULK_UPLOAD_ENDPOINTS.commit(id), { confirmRegistration: true }),
    );
  },
  async cancel(id: string): Promise<UploadDetail> {
    return parseUpload(await http.post<unknown>(BULK_UPLOAD_ENDPOINTS.cancel(id)));
  },
  async downloadReport(id: string, type: BulkReportType, format: DownloadFormat): Promise<Blob> {
    return http.get<Blob>(BULK_UPLOAD_ENDPOINTS.report(id), {
      params: { type, format },
      responseType: 'blob',
    });
  },
};
