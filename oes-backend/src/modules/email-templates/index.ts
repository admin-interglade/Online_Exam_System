import type { AppModule } from '../module.types.js';

import { emailTemplatesController } from './email-templates.controller.js';

import './email-templates.tables.js';

/**
 * Email template management: `/api/v1/admin/email-templates` (docs/email-notifications-api.md).
 * Owns `email_templates` and `email_template_versions`. The email-notifications module creates
 * and renders emails through the exports below.
 */
export const emailTemplatesModule: AppModule = {
  name: 'email-templates',
  prefix: '/admin/email-templates',
  routes: emailTemplatesController,
};

export { renderTemplate, scanTemplate, type TemplateData } from './email-template-engine.js';
export {
  DEFAULT_EMAIL_LANGUAGE,
  EMAIL_EVENT_TYPES,
  EMAIL_EVENTS,
  EMAIL_LANGUAGE_CODES,
  EMAIL_LANGUAGES,
  emailEventLabel,
  type EmailEventType,
  type EmailLanguage,
  emailLanguageLabel,
  isEmailEventType,
  type PlaceholderDefinition,
  placeholdersFor,
} from './email-templates.catalog.js';
export { type ActiveTemplateRow, EmailTemplatesRepository } from './email-templates.repository.js';
export { type RenderedEmail, renderEmail } from './email-templates.rules.js';
