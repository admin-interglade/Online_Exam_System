/**
 * Exam templates reuse the exam permissions of the OES-1 matrix (Portal Admin and Organization
 * Admin hold `exams:manage`), so no new grant or migration is needed.
 */
export const ExamTemplatePermissions = {
  READ: 'exams:read',
  MANAGE: 'exams:manage',
} as const;
