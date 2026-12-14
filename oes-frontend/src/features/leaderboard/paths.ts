const id = (value: string) => encodeURIComponent(value);

export const LEADERBOARD_PATHS = {
  /** Student Dashboard → Leaderboard. */
  student: '/app/student/leaderboard',
  /** Admin → Exams → Leaderboard Management. */
  managementPattern: '/app/admin/exams/:examId/leaderboard',
  management: (examId: string) => `/app/admin/exams/${id(examId)}/leaderboard`,
  /** Admin → Exams → Leaderboard Rules. */
  rulesPattern: '/app/admin/exams/:examId/leaderboard/rules',
  rules: (examId: string) => `/app/admin/exams/${id(examId)}/leaderboard/rules`,
} as const;
