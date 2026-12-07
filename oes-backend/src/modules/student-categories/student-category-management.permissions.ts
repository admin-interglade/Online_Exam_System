/**
 * Permissions of the category and exam configuration routes. Both already exist in the OES-1
 * matrix (migration 202612020007): no new grant. Categories are read by every admin and changed
 * by Portal and Organization Admins; exam configuration is for Portal and Organization Admins.
 */
export const StudentCategoryPermissions = {
  READ: 'student-categories:read',
  MANAGE: 'student-categories:manage',
} as const;
