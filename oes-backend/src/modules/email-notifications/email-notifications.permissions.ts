/**
 * Permission codes of email notification history (migration 202612070001).
 * `email-notifications:read` is granted to Organization Admins and Portal Admins;
 * `email-history:read` to students, for their own emails only.
 */
export const EmailNotificationsPermissions = {
  READ: 'email-notifications:read',
  READ_OWN_HISTORY: 'email-history:read',
} as const;
