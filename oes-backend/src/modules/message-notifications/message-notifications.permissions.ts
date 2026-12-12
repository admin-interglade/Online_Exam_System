/** Permission codes of SMS and WhatsApp notifications (migration 202612070002). */
export const MessageNotificationsPermissions = {
  READ: 'message-notifications:read',
  RETRY: 'message-notifications:retry',
  READ_CHANNELS: 'notification-channels:read',
  MANAGE_CHANNELS: 'notification-channels:manage',
  MANAGE_OWN_PREFERENCES: 'notification-preferences:manage',
  READ_OWN_HISTORY: 'notification-history:read',
} as const;
