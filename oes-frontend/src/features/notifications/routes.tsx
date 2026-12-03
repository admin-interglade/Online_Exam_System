import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';

/**
 * Student notifications: a header bell with the unread count that opens the notification centre
 * in a drawer (no extra page or route). Students only; the backend scopes every request to the
 * signed-in student regardless.
 */
export const notificationsModule: FeatureModule = {
  id: 'notifications',
  routes: [],
  headerActions: [
    {
      id: 'notification-bell',
      // Backend guards: role STUDENT + `notifications:read` (list, count).
      access: { anyRole: [ROLES.STUDENT], allPermissions: ['notifications:read'] },
      load: async () => ({
        default: (await import('./components/NotificationBell')).NotificationBell,
      }),
      order: 10,
    },
  ],
};
