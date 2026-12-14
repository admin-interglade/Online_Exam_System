/**
 * The student's "My Exams" page, from oes-backend docs/my-exams-api.md (paths relative to
 * VITE_API_BASE_URL). The student is the session: no student id is ever sent.
 */
const exam = (id: string) => `/student/exams/${encodeURIComponent(id)}`;

export const MY_EXAMS_ENDPOINTS = {
  /** GET ?tab&page&limit&level&examCycle&q: upcoming and/or past exams, paginated per tab. */
  list: '/student/exams/my-exams',
  /** GET: the iCalendar (.ics) event of an upcoming exam (text/calendar). */
  calendar: (examId: string) => `${exam(examId)}/calendar`,
  /** POST { consentConfirmed: true, clientRequestId }: returns the running attempt (Continue). */
  start: (examId: string) => `${exam(examId)}/start`,
} as const;
