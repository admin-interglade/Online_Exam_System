import { ROUTES } from '@/app/routes/paths';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Question bank review (oes-backend docs/question-bank-api.md). Route guards are for usability;
 * the backend authorizes every call.
 */
export const QUESTION_BANK_PATHS = {
  list: ROUTES.QUESTION_BANK,
  detailPattern: `${ROUTES.QUESTION_BANK}/:questionId`,
  detail: (id: string) => `${ROUTES.QUESTION_BANK}/${encodeURIComponent(id)}`,
} as const;

const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

export const QUESTION_BANK_ACCESS: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['questions:read'],
};

/** Approve and reject. */
export const QUESTION_REVIEW_ACCESS: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['questions:read', 'questions:review'],
};

/** Correct a question before approval, or (de)activate it after. */
export const QUESTION_EDIT_ACCESS: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['questions:read', 'questions:manage'],
};

/** Most questions one review request may carry (the backend's limit). */
export const MAX_REVIEW_BATCH = 500;
export const MAX_REASON_LENGTH = 500;
