/**
 * Public (unauthenticated) website endpoints — PENDING BACKEND CONFIRMATION, except
 * `contactRequests`, whose path and payload are specified in OES-32.
 *
 * OES-29 requires the landing page to read the registration fee from the configuration
 * service (OES-26), but OES-26 only defines an *authenticated* read API and leaves endpoint
 * names to the API sheet. OES-31 likewise leaves the category/eligibility endpoints to the
 * approved API reference. Paths stay `null` until confirmed; the UI then shows a friendly
 * "not yet published" state (or labelled sample data when `VITE_PUBLIC_SAMPLE_DATA=true`)
 * instead of a guessed value. See README → "Pending API contracts".
 */
export const PUBLIC_SITE_ENDPOINTS: {
  /** Public, read-only view of the registration fee from the configuration service. */
  readonly registrationFee: string | null;
  /** Public list of active exam categories (age/grade groups). */
  readonly categories: string | null;
  /** GET: published exam schedules only (no drafts), for the public calendar. */
  readonly examSchedules: string | null;
  /** GET: grades and exams the eligibility form offers. */
  readonly eligibilityOptions: string | null;
  /** POST: evaluates eligibility for a date of birth, grade and (optional) exam. */
  readonly eligibilityCheck: string | null;
  /** POST: submits a contact / enquiry request (OES-32). Relative to the API base URL (`…/api/v1`). */
  readonly contactRequests: string;
} = {
  registrationFee: null,
  categories: null,
  examSchedules: null,
  eligibilityOptions: null,
  eligibilityCheck: null,
  contactRequests: '/contact-requests',
};
