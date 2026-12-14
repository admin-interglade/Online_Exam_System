/**
 * Leaderboard (CONFIRMED: oes-backend docs/leaderboard-api.md). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`). The student is the session: no student id is ever sent.
 */
const id = (value: string) => encodeURIComponent(value);

export const STUDENT_LEADERBOARD_ENDPOINTS = {
  /** GET (?examCycleId&level&categoryId&schoolId&regionId&scope&page&pageSize). */
  leaderboard: '/student/leaderboard',
  /** GET (?examCycleId&level): published leaderboards and the selected one's filter values. */
  options: '/student/leaderboard/options',
} as const;

export const ADMIN_LEADERBOARD_ENDPOINTS = {
  /** GET, PUT { rules, ruleVersion }: the tie-breaking rules of the exam's level. */
  rules: (examId: string) => `/admin/exams/${id(examId)}/leaderboard/rules`,
  /** POST: calculate a new ranking version. */
  calculate: (examId: string) => `/admin/exams/${id(examId)}/leaderboard/calculate`,
  /** GET: calculation and publication status. */
  status: (examId: string) => `/admin/exams/${id(examId)}/leaderboard/status`,
  /** POST { rankingVersion, confirm: true }. */
  publish: (examId: string) => `/admin/exams/${id(examId)}/leaderboard/publish`,
} as const;
