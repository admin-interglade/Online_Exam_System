/** The competition registration form for one exam (opened from the student dashboard). */
export const COMPETITION_REGISTRATION_PATTERN = '/app/student/competitions/:examId/register';

export function competitionRegistrationPath(examId: string): string {
  return `/app/student/competitions/${encodeURIComponent(examId)}/register`;
}
