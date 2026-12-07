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
 * What the agreed backend contract supports today. Category actions follow the endpoint
 * registry (all `null` until a category API is agreed). The R21 / R22 request schema confirms
 * minimum and maximum age only, so every other field stays off and is never sent. Turn a field
 * on only together with the confirmed request field in the service.
 */
export const CATEGORY_CONTRACT: {
  readonly createCategory: boolean;
  readonly editCategory: boolean;
  readonly changeCategoryStatus: boolean;
  readonly examFields: FieldSupport;
} = {
  createCategory: STUDENT_CATEGORY_ENDPOINTS.categories !== null,
  editCategory: STUDENT_CATEGORY_ENDPOINTS.category !== null,
  changeCategoryStatus: STUDENT_CATEGORY_ENDPOINTS.categoryStatus !== null,
  examFields: { name: false, grades: false, ageCutoffDate: false, activeStatus: false },
};
