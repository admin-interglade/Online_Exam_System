import type { AppModule } from '../module.types.js';

import { smsTemplatesController } from './sms-templates.controller.js';

import './sms-templates.tables.js';

/**
 * SMS template management (docs/messaging-api.md). Owns `sms_templates` and
 * `sms_template_versions`, and the catalog of message events and their placeholders.
 */
export const smsTemplatesModule: AppModule = {
  name: 'sms-templates',
  prefix: '/admin/sms-templates',
  routes: smsTemplatesController,
};

export {
  isMessageEventType,
  MESSAGE_EVENT_TYPES,
  MESSAGE_EVENTS,
  messageEvent,
  type MessageEventDefinition,
  messageEventLabel,
  type MessageEventType,
  messagePlaceholders,
} from './message-events.catalog.js';
export { MessageTemplatesPermissions } from './sms-templates.permissions.js';
export { type ActiveSmsTemplateRow, SmsTemplatesRepository } from './sms-templates.repository.js';
export { renderSms, smsMetrics } from './sms-templates.rules.js';
