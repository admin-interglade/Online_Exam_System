import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type EmailTemplate,
  type EmailTemplateInput,
  type EmailTemplateOptions,
  type EmailTemplateUpdate,
  type TemplateContent,
  type TemplateSaveStatus,
} from '@/types/email';
import { maxLength, required } from '@/utils/validators';

/** Create / edit template form. Usability checks only; the backend validates everything. */

export type TemplateValues = {
  templateName: string;
  eventType: string | null;
  language: string | null;
  subject: string;
  htmlBody: string;
  textBody: string;
  status: TemplateSaveStatus;
};

export type ContentField = 'subject' | 'htmlBody' | 'textBody';

export const EMPTY_TEMPLATE: TemplateValues = {
  templateName: '',
  eventType: null,
  language: null,
  subject: '',
  htmlBody: '',
  textBody: '',
  status: 'DRAFT',
};

/** Used until the backend's limits are loaded; the backend enforces its own either way. */
export const FALLBACK_LIMITS: EmailTemplateOptions['limits'] = {
  templateName: 150,
  subject: 200,
  htmlBody: 100_000,
  textBody: 50_000,
};

export function templateValidation(
  limits: EmailTemplateOptions['limits'],
): ValidationSchema<TemplateValues> {
  return {
    templateName: [required('Enter the template name.'), maxLength(limits.templateName)],
    eventType: [required('Choose the event type.')],
    language: [required('Choose the language.')],
    subject: [required('Enter the subject.'), maxLength(limits.subject)],
    htmlBody: [required('Enter the HTML body.'), maxLength(limits.htmlBody)],
    textBody: [required('Enter the plain-text body.'), maxLength(limits.textBody)],
  };
}

/** A save continues as a draft: an active or inactive version is never edited in place. */
export function valuesFromTemplate(template: EmailTemplate): TemplateValues {
  return {
    templateName: template.templateName,
    eventType: template.eventType,
    language: template.language,
    subject: template.subject,
    htmlBody: template.htmlBody,
    textBody: template.textBody,
    status: template.latestVersionStatus === 'INACTIVE' ? 'INACTIVE' : 'DRAFT',
  };
}

export function toContent(values: TemplateValues): TemplateContent {
  return { subject: values.subject.trim(), htmlBody: values.htmlBody, textBody: values.textBody };
}

export function toInput(values: TemplateValues): EmailTemplateInput {
  return {
    templateName: values.templateName.trim(),
    eventType: values.eventType ?? '',
    language: values.language ?? '',
    ...toContent(values),
    status: values.status,
  };
}

export function toUpdate(values: TemplateValues, template: EmailTemplate): EmailTemplateUpdate {
  return {
    templateName: values.templateName.trim(),
    ...toContent(values),
    status: values.status,
    baseVersion: template.version,
  };
}

/** Inserts `before` + selection + `after` at the control's selection; returns the new caret. */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  before: string,
  after = '',
): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  const next = `${value.slice(0, from)}${before}${value.slice(from, to)}${after}${value.slice(to)}`;
  return { value: next, caret: to + before.length + after.length };
}

/** Field errors from a rejected save (`body.subject` → `subject`). */
export function templateServerErrors(
  error: unknown,
): Partial<Record<keyof TemplateValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'EMAIL_TEMPLATE_EXISTS') {
    return {
      language: 'A template for this event type and language already exists. Edit it instead.',
    };
  }
  if (apiError.kind !== 'validation') return {};
  const errors: Partial<Record<keyof TemplateValues, string>> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    const key = field.replace(/^body\./, '');
    if (key in EMPTY_TEMPLATE) errors[key as keyof TemplateValues] = issue;
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'EMAIL_TEMPLATE_EXISTS') {
    return 'A template for this event type and language already exists.';
  }
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'forbidden':
      return 'You do not have permission to change email templates.';
    case 'notFound':
      return 'This template no longer exists.';
    case 'conflict':
      return 'Someone else saved this template while you were editing. Copy your changes, reload the page and apply them to the latest version.';
    case 'network':
    case 'timeout':
    case 'server':
    case 'rateLimited':
      return apiError.userMessage;
    default:
      return 'The template could not be saved. Please try again.';
  }
}
