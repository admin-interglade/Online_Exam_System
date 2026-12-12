import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Taking a practice test is for signed-in students (`attempts:take`). Usability only: the
 * backend authorizes every call and an attempt can only be opened by its owner.
 */
export const PRACTICE_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['attempts:take'],
};
