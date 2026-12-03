/**
 * Public (unauthenticated) website endpoints. CONFIRMED: implemented by the oes-backend
 * `public-site` module (`/public/*`) and `contact-requests` module. Paths are relative to the
 * API base URL (`…/api/v1`); responses use the `{ data }` envelope.
 *
 * A path set to `null` turns that section off: the UI then shows a friendly "not yet
 * published" state (or labelled sample data when `VITE_PUBLIC_SAMPLE_DATA=true`).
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
  registrationFee: '/public/registration-fee',
  categories: '/public/categories',
  examSchedules: '/public/exam-schedules',
  eligibilityOptions: '/public/eligibility-options',
  eligibilityCheck: '/public/eligibility-check',
  contactRequests: '/contact-requests',
};
