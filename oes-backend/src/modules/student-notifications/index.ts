import type { AppModule } from '../module.types.js';

import { studentNotificationsController } from './student-notifications.controller.js';

/** Public surface of the student-notifications module: `/api/v1/student/notifications`. */
export const studentNotificationsModule: AppModule = {
  name: 'student-notifications',
  prefix: '/student/notifications',
  routes: studentNotificationsController,
};

export { isInAppLink } from './student-notifications.rules.js';
export { NotificationPublisher } from './student-notifications.service.js';
export {
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
} from './student-notifications.tables.js';
export type { NewNotification } from './student-notifications.types.js';
