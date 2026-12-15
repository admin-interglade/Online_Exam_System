/**
 * Permission codes of question bank review. `questions:read` / `questions:manage` come from the
 * OES-1 matrix; `questions:review` from migration 202612250001 (Portal and Organization Admin).
 */
export const QuestionBankPermissions = {
  READ: 'questions:read',
  MANAGE: 'questions:manage',
  REVIEW: 'questions:review',
} as const;
