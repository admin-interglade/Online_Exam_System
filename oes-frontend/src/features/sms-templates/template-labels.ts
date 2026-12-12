import { normalizeApiError } from '@/services/api/api-error';
import {
  type MessagePerson,
  type SmsEncoding,
  type SmsTemplateStatus,
  type SmsTemplateSummary,
  type SmsValidation,
} from '@/types/messaging';

/** Plain-language explanations of what the backend reports about an SMS template. */

export const STATUS_LABEL: Readonly<Record<SmsTemplateStatus, string>> = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
};

export const STATUS_TEXT: Readonly<Record<SmsTemplateStatus, string>> = {
  DRAFT: 'Still being written. It is not used for any message.',
  ACTIVE: 'New messages for this event and language are created with the active version.',
  INACTIVE: 'Not used for new messages until a version is activated.',
};

export const ENCODING_LABEL: Readonly<Record<SmsEncoding, string>> = {
  GSM_7: 'GSM-7 (standard characters)',
  UNICODE: 'Unicode (regional script or special characters)',
};

/** Said wherever a version is edited, activated or deactivated. */
export const QUEUED_MESSAGES_TEXT =
  'Every message keeps the template version it was created with. Messages that are already queued or sent are not changed.';

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const person = (value: MessagePerson | null): string => value?.name ?? '—';
export const orDash = (value: string | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : value;
export const placeholderToken = (name: string): string => `{{${name}}}`;

export function describeTarget(template: Pick<SmsTemplateSummary, 'eventLabel' | 'languageLabel'>) {
  return `${template.eventLabel} messages in ${template.languageLabel}`;
}

/** "142 characters · 1 SMS part" as the operator counts and bills the rendered message. */
export function describeLength(metrics: {
  characterCount: number;
  segments: number;
  encoding: SmsEncoding;
}): string {
  return `${metrics.characterCount.toLocaleString('en-IN')} ${
    metrics.characterCount === 1 ? 'character' : 'characters'
  } · ${String(metrics.segments)} SMS ${metrics.segments === 1 ? 'part' : 'parts'} · ${
    ENCODING_LABEL[metrics.encoding]
  }`;
}

/** The backend's placeholder findings as sentences; empty when there are none. */
export function placeholderProblems(validation: SmsValidation): string[] {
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
  if (validation.missingRequiredPlaceholders.length > 0) {
    problems.push(
      `Required but missing: ${validation.missingRequiredPlaceholders.map(placeholderToken).join(', ')}.`,
    );
  }
  return problems;
}

/** Every reason the backend gives against activation, DLT included. */
export function validationProblems(validation: SmsValidation): string[] {
  return [
    ...placeholderProblems(validation),
    ...(validation.dltValidation.valid
      ? []
      : [validation.dltValidation.message ?? 'The DLT details do not match this template.']),
  ];
}

/** Why an activation or deactivation was refused, in plain language. */
export function statusChangeFailure(error: unknown, activating: boolean): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'SMS_TEMPLATE_INVALID') {
    return 'The backend check found problems with this template, so the version was not activated.';
  }
  switch (apiError.kind) {
    case 'conflict':
      return activating
        ? 'The template changed in the meantime. Refresh and try again.'
        : 'No version of this template is active any more. Refresh to see its current status.';
    case 'notFound':
      return 'This template or version no longer exists.';
    case 'forbidden':
      return 'You do not have permission to change SMS templates.';
    default:
      return apiError.userMessage;
  }
}

/** The issues the backend listed when it refused to activate a version. */
export function activationIssues(error: unknown): string[] {
  const apiError = normalizeApiError(error);
  if (apiError.code !== 'SMS_TEMPLATE_INVALID') return [];
  return apiError.fieldErrors.map((detail) => detail.issue);
}
