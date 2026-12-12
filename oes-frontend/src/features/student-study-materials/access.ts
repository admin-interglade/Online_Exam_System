import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Study materials are for students: STUDENT with `study-materials:view`. Usability only: the
 * backend decides which materials each student may see and answers every open and download
 * itself (an unknown or hidden id is a 404).
 */
export const STUDENT_STUDY_MATERIALS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['study-materials:view'],
};
