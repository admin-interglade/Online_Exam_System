import type { AppModule } from '../module.types.js';

import {
  messageDelivery,
  messageNotificationsController,
  messagingWebhookController,
  notificationChannelsController,
  notificationPreferencesController,
  studentNotificationHistoryController,
  whatsappTemplatesController,
} from './message-notifications.controller.js';

import './message-notifications.tables.js';

/**
 * SMS and WhatsApp notifications (docs/messaging-api.md). Owns the message queue and its
 * history, the channel configuration, the copy of the provider's WhatsApp templates and the
 * students' notification preferences, and runs the delivery job.
 *
 * Other modules send a message with `MessageNotificationQueue.enqueue(...)`.
 */
export const messageNotificationsModule: AppModule = {
  name: 'message-notifications',
  prefix: '/admin/message-notifications',
  routes: messageNotificationsController,
  jobs: (deps) => [messageDelivery(deps).job()],
};

export const notificationChannelsModule: AppModule = {
  name: 'notification-channels',
  prefix: '/admin/notification-channels',
  routes: notificationChannelsController,
};

export const whatsappTemplatesModule: AppModule = {
  name: 'whatsapp-templates',
  prefix: '/admin/whatsapp-templates',
  routes: whatsappTemplatesController,
};

export const notificationPreferencesModule: AppModule = {
  name: 'student-notification-preferences',
  prefix: '/student/notification-preferences',
  routes: notificationPreferencesController,
};

export const studentNotificationHistoryModule: AppModule = {
  name: 'student-notification-history',
  prefix: '/student/notification-history',
  routes: studentNotificationHistoryController,
};

/** `/api/v1/webhooks/messaging`: signed delivery callbacks from the SMS / WhatsApp provider. */
export const messagingWebhookModule: AppModule = {
  name: 'messaging-webhooks',
  prefix: '/webhooks/messaging',
  routes: messagingWebhookController,
};

export { MessageDeliveryService } from './message-delivery.service.js';
export {
  type EnqueueMessageInput,
  type EnqueueMessageResult,
  MessageNotificationQueue,
} from './message-notification-queue.js';
export { MESSAGING_WEBHOOK_HEADERS } from './message-notifications.controller.js';
export { MessageNotificationsPermissions } from './message-notifications.permissions.js';
export {
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  type MessageChannel,
  type MessageStatus,
} from './message-notifications.rules.js';
export { NotificationSettingsRepository } from './notification-settings.repository.js';
