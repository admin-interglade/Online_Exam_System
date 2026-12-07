import { normalizeApiError } from '@/services/api/api-error';
import {
  type EmailPerson,
  type EmailTemplateSummary,
  type TemplateBodyField,
  type TemplateStatus,
  type TemplateValidation,
} from '@/types/email';

/** Plain-language explanations of what the backend reports about a template. */

export const STATUS_LABEL: Readonly<Record<TemplateStatus, string>> = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
};

export const STATUS_TEXT: Readonly<Record<TemplateStatus, string>> = {
  DRAFT: 'Still being written. It is not used for any email.',
  ACTIVE: 'New emails for this event and language are created with the active version.',
  INACTIVE: 'Not used for new emails until a version is activated.',
};

export const BODY_LABEL: Readonly<Record<TemplateBodyField, string>> = {
  htmlBody: 'HTML body',
  textBody: 'plain-text body',
};

/** Said wherever a version is edited, activated or deactivated. */
export const QUEUED_EMAILS_TEXT =
  'Every email keeps the template version it was created with. Emails that are already queued or sent are not changed.';

export const TEST_EMAIL_TEXT =
  'A test email is rendered with sample data and marked as a test. It does not start a registration, payment, result or any other production event, and it is not listed in the notification history.';

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const person = (value: EmailPerson | null): string => value?.name ?? '—';

export const placeholderToken = (name: string): string => `{{${name}}}`;

/** "English · version 3" style description of what an action applies to. */
export function describeTarget(
  template: Pick<EmailTemplateSummary, 'eventLabel' | 'languageLabel'>,
) {
  return `${template.eventLabel} emails in ${template.languageLabel}`;
}

/** The backend's placeholder findings as sentences; empty when the content is valid. */
export function validationProblems(validation: TemplateValidation): string[] {
  const problems: string[] = [];
  if (validation.invalidPlaceholders.length > 0) {
    problems.push(
      `Not written as a placeholder: ${validation.invalidPlaceholders.join(', ')}. Use the form {{name}}.`,
    );
  }
  if (validation.unsupportedPlaceholders.length > 0) {
    problems.push(
      `Not available for this event: ${validation.unsupportedPlaceholders.map(placeholderToken).join(', ')}.`,
    );
  }
  for (const missing of validation.missingRequiredPlaceholders) {
    problems.push(
      `Required placeholder ${placeholderToken(missing.name)} is missing from the ${missing.missingIn
        .map((field) => BODY_LABEL[field])
        .join(' and the ')}.`,
    );
  }
  return problems;
}

/** Why an activation or deactivation was refused, in plain language. */
export function statusChangeFailure(error: unknown, activating: boolean): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'EMAIL_TEMPLATE_INVALID') {
    return 'The backend check found problems with the placeholders, so this version was not activated.';
  }
  switch (apiError.kind) {
    case 'conflict':
      return activating
        ? 'The template changed in the meantime. Refresh and try again.'
        : 'No version of this template is active any more. Refresh to see its current status.';
    case 'notFound':
      return 'This template or version no longer exists.';
    case 'forbidden':
      return 'You do not have permission to change email templates.';
    default:
      return apiError.userMessage;
  }
}

/** The issues the backend listed when it refused to activate a version. */
export function activationIssues(error: unknown): string[] {
  const apiError = normalizeApiError(error);
  if (apiError.code !== 'EMAIL_TEMPLATE_INVALID') return [];
  return apiError.fieldErrors.map((detail) => detail.issue);
}
