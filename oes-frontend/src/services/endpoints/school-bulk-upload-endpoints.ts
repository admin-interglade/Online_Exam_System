/**
 * Bulk student registration by Excel/CSV. CONFIRMED: implemented by the oes-backend
 * `school-bulk-uploads` module (ADR 0013), School Admins with `students:manage` and a
 * school-scoped session. Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 *
 * The school is taken from the session. NEVER send a school id: the backend rejects it (400).
 */
const enc = encodeURIComponent;

export const BULK_UPLOAD_ENDPOINTS = {
  /** GET: limits, template columns, confirmation window, retention, duplicate policy. */
  options: '/school-admin/bulk-uploads/options',
  /** GET ?format=xlsx|csv: the registration template (attachment). */
  template: '/school-admin/bulk-uploads/template',
  /** GET ?from&to&status&q&page&pageSize: history. POST raw file ?fileName&parentUploadId. */
  uploads: '/school-admin/bulk-uploads',
  /** GET: one upload with progress, notifications, retries and allowed actions. */
  upload: (id: string) => `/school-admin/bulk-uploads/${enc(id)}`,
  /** GET ?status&page&pageSize: row-level results. */
  rows: (id: string) => `/school-admin/bulk-uploads/${enc(id)}/rows`,
  /** POST { confirmRegistration: true } (idempotent). */
  commit: (id: string) => `/school-admin/bulk-uploads/${enc(id)}/commit`,
  /** POST: cancel an upload waiting for confirmation. */
  cancel: (id: string) => `/school-admin/bulk-uploads/${enc(id)}/cancel`,
  /** GET ?type=validation-errors|results|failed-rows&format=xlsx|csv (attachment). */
  report: (id: string) => `/school-admin/bulk-uploads/${enc(id)}/report`,
} as const;
