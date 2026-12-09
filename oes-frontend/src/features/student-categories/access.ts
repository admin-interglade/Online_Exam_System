import { STUDENT_CATEGORY_ENDPOINTS } from '@/services/endpoints';
import { type AccessRequirement } from '@/types/auth';

export const STUDENT_CATEGORIES_PATH = '/app/student-categories';

/** Query parameter holding the exam whose eligibility settings are open. */
export const EXAM_PARAM = 'exam';

/*
 * Permissions from the backend matrix. Usability only: the backend authorizes every call.
 */
export const CATEGORIES_VIEW: AccessRequirement = {
  allPermissions: ['student-categories:read'],
};

export const CATEGORIES_MANAGE: AccessRequirement = {
  allPermissions: ['student-categories:read', 'student-categories:manage'],
};

export const EXAM_CONFIG_VIEW: AccessRequirement = { allPermissions: ['exams:read'] };

export const EXAM_CONFIG_MANAGE: AccessRequirement = {
  allPermissions: ['exams:read', 'exams:manage'],
};

/** Which eligibility fields the confirmed request schema accepts. */
export interface FieldSupport {
  readonly name: boolean;
  readonly grades: boolean;
  readonly ageCutoffDate: boolean;
  readonly activeStatus: boolean;
}

/**
 * What the backend contract supports. Category actions follow the endpoint registry
 * (`/admin/student-categories`). `examFields` covers the exam eligibility dialog (R22): an exam
 * carries only its own minimum and maximum age, so the category fields stay off there and are
 * never sent with an exam; they are edited on the category itself.
 */
export const CATEGORY_CONTRACT: {
  readonly createCategory: boolean;
  readonly editCategory: boolean;
  readonly changeCategoryStatus: boolean;
  readonly examFields: FieldSupport;
} = {
  createCategory: STUDENT_CATEGORY_ENDPOINTS.categories !== null,
  editCategory: STUDENT_CATEGORY_ENDPOINTS.category !== null,
  changeCategoryStatus:
    STUDENT_CATEGORY_ENDPOINTS.activateCategory !== null &&
    STUDENT_CATEGORY_ENDPOINTS.deactivateCategory !== null,
  examFields: { name: false, grades: false, ageCutoffDate: false, activeStatus: false },
};
