import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type SmsContent,
  type SmsSaveStatus,
  type SmsTemplate,
  type SmsTemplateInput,
  type SmsTemplateOptions,
  type SmsTemplateUpdate,
} from '@/types/messaging';
import { maxLength, pattern, required } from '@/utils/validators';

/** Create / edit SMS template form. Usability checks only; the backend validates everything. */

export type SmsTemplateValues = {
  templateName: string;
  eventType: string | null;
  language: string | null;
  templateText: string;
  dltTemplateId: string;
  dltApprovedText: string;
  status: SmsSaveStatus;
};

export const EMPTY_TEMPLATE: SmsTemplateValues = {
  templateName: '',
  eventType: null,
  language: null,
  templateText: '',
  dltTemplateId: '',
  dltApprovedText: '',
  status: 'DRAFT',
};

/** Used until the backend's limits are loaded; the backend enforces its own either way. */
export const FALLBACK_LIMITS: SmsTemplateOptions['limits'] = {
  templateName: 150,
  templateText: 1000,
  dltTemplateId: 30,
  dltApprovedText: 1000,
};

/** The shape the backend accepts for a DLT template ID. Empty is allowed while drafting. */
export const DLT_TEMPLATE_ID_PATTERN = /^[A-Za-z0-9_-]{4,30}$/;

export function templateValidation(
  limits: SmsTemplateOptions['limits'],
): ValidationSchema<SmsTemplateValues> {
  return {
    templateName: [maxLength(limits.templateName)],
    eventType: [required('Choose the event type.')],
    language: [required('Choose the language.')],
    templateText: [required('Enter the template text.'), maxLength(limits.templateText)],
    dltTemplateId: [
      pattern(
        /^$|^\s*[A-Za-z0-9_-]{4,30}\s*$/,
        'Use 4 to 30 letters, digits, hyphens or underscores.',
      ),
    ],
    dltApprovedText: [maxLength(limits.dltApprovedText)],
  };
}

/** A save continues as a draft: an active or inactive version is never edited in place. */
export function valuesFromTemplate(template: SmsTemplate): SmsTemplateValues {
  return {
    templateName: template.templateName,
    eventType: template.eventType,
    language: template.language,
    templateText: template.templateText,
    dltTemplateId: template.dltTemplateId ?? '',
    dltApprovedText: template.dltApprovedText ?? '',
    status: template.latestVersionStatus === 'INACTIVE' ? 'INACTIVE' : 'DRAFT',
  };
}

const blankToNull = (value: string) => (value.trim() === '' ? null : value.trim());

export function toContent(values: SmsTemplateValues): SmsContent {
  return {
    templateText: values.templateText,
    dltTemplateId: blankToNull(values.dltTemplateId),
    dltApprovedText: blankToNull(values.dltApprovedText),
  };
}

/** Content the backend can check: text present, and a DLT ID that is empty or well-formed. */
export function isCheckable(values: SmsTemplateValues): boolean {
  const id = values.dltTemplateId.trim();
  return (
    values.eventType !== null &&
    values.templateText.trim() !== '' &&
    (id === '' || DLT_TEMPLATE_ID_PATTERN.test(id))
  );
}

const nameOf = (values: SmsTemplateValues) =>
  values.templateName.trim() === '' ? {} : { templateName: values.templateName.trim() };

export function toInput(values: SmsTemplateValues): SmsTemplateInput {
  return {
    ...nameOf(values),
    eventType: values.eventType ?? '',
    language: values.language ?? '',
    ...toContent(values),
    status: values.status,
  };
}

export function toUpdate(values: SmsTemplateValues, template: SmsTemplate): SmsTemplateUpdate {
  return {
    ...nameOf(values),
    ...toContent(values),
    status: values.status,
    baseVersion: template.version,
  };
}

/** Inserts `token` at the control's selection; returns the new value and caret. */
export function insertAt(
  value: string,
  start: number,
  end: number,
  token: string,
): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  return { value: `${value.slice(0, from)}${token}${value.slice(to)}`, caret: from + token.length };
}

/** Field errors from a rejected save (`body.templateText` → `templateText`). */
export function templateServerErrors(
  error: unknown,
): Partial<Record<keyof SmsTemplateValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'SMS_TEMPLATE_EXISTS') {
    return {
      language: 'A template for this event type and language already exists. Edit it instead.',
    };
  }
  if (apiError.kind !== 'validation') return {};
  const errors: Partial<Record<keyof SmsTemplateValues, string>> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    const key = field.replace(/^body\./, '');
    if (key in EMPTY_TEMPLATE) errors[key as keyof SmsTemplateValues] = issue;
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'SMS_TEMPLATE_EXISTS') {
    return 'A template for this event type and language already exists.';
  }
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'forbidden':
      return 'You do not have permission to change SMS templates.';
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
