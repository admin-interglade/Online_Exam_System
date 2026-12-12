import type { AppModule } from '../module.types.js';

import {
  emailDelivery,
  emailNotificationsController,
  emailWebhookController,
  studentEmailHistoryController,
} from './email-notifications.controller.js';

import './email-notifications.tables.js';

/**
 * Email notifications (docs/email-notifications-api.md). Owns `email_notifications`,
 * `email_delivery_attempts` and `email_notification_events`, and runs the delivery job.
 *
 * Other modules send a templated email with `EmailNotificationQueue.enqueue(...)`.
 */
export const emailNotificationsModule: AppModule = {
  name: 'email-notifications',
  prefix: '/admin/email-notifications',
  routes: emailNotificationsController,
  jobs: (deps) => [emailDelivery(deps).job()],
};

/** `/api/v1/student/email-history`: a student's own emails. */
export const studentEmailHistoryModule: AppModule = {
  name: 'student-email-history',
  prefix: '/student/email-history',
  routes: studentEmailHistoryController,
};

/** `/api/v1/webhooks/email`: signed delivery callbacks from the email provider. */
export const emailWebhookModule: AppModule = {
  name: 'email-webhooks',
  prefix: '/webhooks/email',
  routes: emailWebhookController,
};

export { EmailDeliveryService } from './email-delivery.service.js';
export {
  EmailNotificationQueue,
  type EnqueueEmailInput,
  type EnqueueEmailResult,
} from './email-notification-queue.js';
export { EMAIL_WEBHOOK_HEADERS } from './email-notifications.controller.js';
export { DELIVERY_STATUSES, type DeliveryStatus } from './email-notifications.rules.js';
