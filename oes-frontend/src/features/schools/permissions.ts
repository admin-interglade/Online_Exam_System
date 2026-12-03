import { type AccessRequirement } from '@/types/auth';

/**
 * `schools:manage` comes from the backend permission matrix (Portal Admin and Organization
 * Admin). Usability only: every school API call is authorized by the backend.
 */
export const SCHOOL_PERMISSIONS = {
  MANAGE: 'schools:manage',
} as const;

export const SCHOOL_MANAGEMENT_ACCESS: AccessRequirement = {
  allPermissions: [SCHOOL_PERMISSIONS.MANAGE],
};
