/**
 * Exam configuration (Portal Admin), API references R20–R22. Paths are relative to
 * VITE_API_BASE_URL. Only minimum and maximum age are confirmed on these requests; see
 * docs/api-contracts/student-categories.md.
 */
export const EXAM_CONFIGURATION_ENDPOINTS = {
  /** R21. POST: create an exam. */
  exams: '/admin/exams',
  /** R20. GET: one exam's configuration. R22. PUT: update it. */
  exam: (id: string) => `/admin/exams/${encodeURIComponent(id)}`,
} as const;

/**
 * Student category management. NOT CONFIRMED: no category list, create, update or status
 * endpoint exists in the API specification. `null` keeps the matching action switched off in the
 * UI; set a path here only once the backend team has agreed the contract.
 */
export const STUDENT_CATEGORY_ENDPOINTS: {
  /** GET: every category (active and inactive) with ranges and status. POST: create. */
  readonly categories: string | null;
  /** PUT: update one category. */
  readonly category: ((id: string) => string) | null;
  /** Activate or deactivate one category. */
  readonly categoryStatus: ((id: string) => string) | null;
} = {
  categories: null,
  category: null,
  categoryStatus: null,
};
