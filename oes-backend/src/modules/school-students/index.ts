import type { AppModule } from '../module.types.js';

import { guardianConsentController } from './guardian-consent.controller.js';
import { schoolStudentsController } from './school-students.controller.js';

/**
 * Students registered and managed by their school (ADR 0013): `/api/v1/school-admin/students/*`
 * for School Admins. Owns `school_student_registrations` and `guardian_consents`.
 */
export const schoolStudentsModule: AppModule = {
  name: 'school-students',
  prefix: '/school-admin/students',
  routes: schoolStudentsController,
};

/** The student's own guardian consent at first sign-in: `/api/v1/student/guardian-consent`. */
export const guardianConsentModule: AppModule = {
  name: 'guardian-consent',
  prefix: '/student/guardian-consent',
  routes: guardianConsentController,
};

/** Used by bulk uploads, so every bulk row is registered exactly like a single registration. */
export {
  type CheckedStudent,
  checkStudentFields,
  type CreatedStudent,
  DUPLICATE_MESSAGES,
  FIELD_LABELS,
  type FieldIssue,
  type FieldIssueCode,
  type SchoolContext,
  SchoolStudentRegistrar,
  type StudentField,
} from './school-student-registrar.js';
export { SCHOOL_STUDENTS_MANAGE, SCHOOL_STUDENTS_READ } from './school-students.permissions.js';
export { type SchoolScope, SchoolStudentsRepository } from './school-students.repository.js';
export { type StudentFields, studentFieldsSchema } from './school-students.schemas.js';
export { requireSchoolScope, SchoolStudentsService } from './school-students.service.js';
