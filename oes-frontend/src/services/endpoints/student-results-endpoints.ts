/**
 * A student's previous results, from oes-backend docs/practice-tests-api.md (paths relative to
 * VITE_API_BASE_URL). The student is the session: no student id is ever sent.
 */
export const STUDENT_RESULTS_ENDPOINTS = {
  /** GET ?testType=PRACTICE&page&pageSize&fromDate&toDate&categoryId&sortBy&sortOrder: completed attempts. */
  results: '/student/results',
  /** GET ?categoryId&fromDate&toDate: score trend, topic performance and study materials. */
  analytics: '/student/results/analytics',
} as const;
