/**
 * Portal Admin and Organization Admin account management. CONFIRMED: implemented by the
 * oes-backend `admin-user-management` module (ADR 0017, `/api/v1/admin-users/*`, Organization
 * Admin with `users:manage`). Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 */
export const ADMIN_USER_ENDPOINTS = {
  /** GET ?page&pageSize&q&role&status&sort; POST { name, email, mobile, role } (invite). */
  list: '/admin-users',
  /** GET one account; PATCH { name?, email?, mobile?, role?, reason? }. */
  detail: (id: string) => `/admin-users/${encodeURIComponent(id)}`,
  /** POST { reason? }: blocks sign-in and ends the account's sessions. 409 LAST_ORGANIZATION_ADMIN. */
  deactivate: (id: string) => `/admin-users/${encodeURIComponent(id)}/deactivate`,
  /** POST { reason? }. */
  reactivate: (id: string) => `/admin-users/${encodeURIComponent(id)}/reactivate`,
  /** POST: emails the normal reset link; never returns the link. 409 / 429 when refused. */
  passwordReset: (id: string) => `/admin-users/${encodeURIComponent(id)}/password-reset`,
  /** POST: sends the invitation again with a new link. */
  invitation: (id: string) => `/admin-users/${encodeURIComponent(id)}/invitation`,
  /** GET: administrative history. */
  history: (id: string) => `/admin-users/${encodeURIComponent(id)}/history`,
} as const;
