/**
 * Competition registration (student enrolls in an exam). PROPOSED, pending backend confirmation:
 * README "Pending API contracts" #25 and docs/api-contracts/competition-registration.md. The
 * student is identified by the session cookie only: no student id is ever sent.
 */
export const COMPETITION_REGISTRATION_ENDPOINTS = {
  /** POST { parentGuardianName, email, mobile, address }: creates the exam registration. */
  register: (examId: string) => `/student/exams/${encodeURIComponent(examId)}/registrations`,
} as const;
