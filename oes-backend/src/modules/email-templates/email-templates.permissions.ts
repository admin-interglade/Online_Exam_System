/**
 * Permission codes of email template management (migration 202612070001). Both are granted to
 * Portal Admins only; the controller also checks the role.
 */
export const EmailTemplatesPermissions = {
  READ: 'email-templates:read',
  MANAGE: 'email-templates:manage',
} as const;
