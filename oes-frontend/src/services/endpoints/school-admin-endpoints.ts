/**
 * School Admin account management. CONFIRMED: implemented by the oes-backend
 * `school-admin-management` module (ADR 0009, `/api/v1/school-admins/*`, permission
 * `schools:manage`). Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 */
export const SCHOOL_ADMIN_ENDPOINTS = {
  /** GET ?page&pageSize&q&schoolId&status&sort; POST { name, email, mobile, username, schoolId }. */
  list: '/school-admins',
  /** GET one account; PATCH { name?, email?, mobile?, username?, schoolId? }. */
  detail: (id: string) => `/school-admins/${encodeURIComponent(id)}`,
  /** POST { reason? }: blocks sign-in and ends the account's sessions. */
  deactivate: (id: string) => `/school-admins/${encodeURIComponent(id)}/deactivate`,
  /** POST { reason? }: `account.access` says whether it can sign in yet. */
  reactivate: (id: string) => `/school-admins/${encodeURIComponent(id)}/reactivate`,
  /** POST: emails the normal reset link; never returns the link. 409 / 429 when refused. */
  passwordReset: (id: string) => `/school-admins/${encodeURIComponent(id)}/password-reset`,
  /** POST: sends the invitation again with a new link. */
  invitation: (id: string) => `/school-admins/${encodeURIComponent(id)}/invitation`,
  /** GET: administrative history (`available: false` when not kept in the database). */
  history: (id: string) => `/school-admins/${encodeURIComponent(id)}/history`,
} as const;
