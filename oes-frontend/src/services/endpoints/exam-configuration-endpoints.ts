/**
 * Exam configuration (Portal Admin), API references R20–R22 (oes-backend `modules/exams`,
 * `admin-exams.schemas.ts`). Paths are relative to VITE_API_BASE_URL.
 */
export const EXAM_CONFIGURATION_ENDPOINTS = {
  /** R21. POST: create an exam. */
  exams: '/admin/exams',
  /** R20. GET: one exam's configuration. R22. PUT: update it. */
  exam: (id: string) => `/admin/exams/${encodeURIComponent(id)}`,
} as const;

/**
 * Student category management (Portal / Organization Admin): oes-backend
 * `modules/student-categories` (`/admin/student-categories`). There is deliberately no DELETE.
 * Contract: docs/api-contracts/student-categories.md.
 */
export const STUDENT_CATEGORY_ENDPOINTS: {
  /** GET ?page&pageSize&q&status&age&grade: `data[]` + `meta.pagination`. POST: create. */
  readonly categories: string | null;
  /** GET: one category with its exams. PUT: change the fields sent (+ expectedUpdatedAt). */
  readonly category: ((id: string) => string) | null;
  /** POST { expectedUpdatedAt? }: activate one category. */
  readonly activateCategory: ((id: string) => string) | null;
  /** POST { expectedUpdatedAt? }: deactivate one category. */
  readonly deactivateCategory: ((id: string) => string) | null;
} = {
  categories: '/admin/student-categories',
  category: (id) => `/admin/student-categories/${encodeURIComponent(id)}`,
  activateCategory: (id) => `/admin/student-categories/${encodeURIComponent(id)}/activate`,
  deactivateCategory: (id) => `/admin/student-categories/${encodeURIComponent(id)}/deactivate`,
};
