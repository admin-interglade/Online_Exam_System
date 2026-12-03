/**
 * School management and School Admin onboarding. CONFIRMED: implemented by the oes-backend
 * `school-management` module (ADR 0008, `/api/v1/schools/*`, permission `schools:manage`).
 * Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 *
 * Onboarding is several requests, never one: create the school, create its School Admin (which
 * emails the invitation), and re-send the invitation if delivery failed.
 */
export const SCHOOL_ENDPOINTS = {
  /** GET: boards, states, grades, statuses, code rules, logo limits, export limit. */
  options: '/schools/options',
  /** GET ?page&pageSize&q&status&board&state&city&sort; POST: create (201, or 200 on replay). */
  list: '/schools',
  /** GET with the list filters: CSV attachment. 400 above the export row limit. */
  export: '/schools/export',
  /** GET: a code that is free right now (not reserved). */
  codeSuggestion: '/schools/code-suggestion',
  /** GET ?code: whether a manual code is valid and free (advisory; create re-checks). */
  codeAvailability: '/schools/code-availability',
  /** POST raw image body (Content-Type image/png|jpeg|webp): returns the logo reference. */
  logos: '/schools/logos',
  /** GET one school; PATCH editable details. */
  detail: (id: string) => `/schools/${encodeURIComponent(id)}`,
  /** GET: the logo image bytes. */
  logo: (id: string) => `/schools/${encodeURIComponent(id)}/logo`,
  /** POST: deactivate (ends School Admin sessions; students are kept). */
  deactivate: (id: string) => `/schools/${encodeURIComponent(id)}/deactivate`,
  /** POST: activate again. */
  activate: (id: string) => `/schools/${encodeURIComponent(id)}/activate`,
  /** GET: School Admins with invitation status; POST: create one and send the invitation. */
  admins: (id: string) => `/schools/${encodeURIComponent(id)}/admins`,
  /** POST: send the invitation again (new link; cooldown after a successful send). */
  invitation: (id: string, userId: string) =>
    `/schools/${encodeURIComponent(id)}/admins/${encodeURIComponent(userId)}/invitation`,
} as const;
