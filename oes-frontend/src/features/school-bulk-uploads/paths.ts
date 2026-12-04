/** Bulk student registration (School Admin). History filters are query parameters. */
export const BULK_UPLOAD_PATHS = {
  history: '/app/school/bulk-uploads',
  upload: '/app/school/bulk-uploads/new',
  detailPattern: '/app/school/bulk-uploads/:uploadId',
  detail: (id: string) => `/app/school/bulk-uploads/${encodeURIComponent(id)}`,
  /** The upload screen, set up to retry an upload's failed rows. */
  retry: (parentId: string) =>
    `/app/school/bulk-uploads/new?retryOf=${encodeURIComponent(parentId)}`,
} as const;
