import { normalizeApiError } from '@/services/api/api-error';
import {
  type WhatsappApprovalStatus,
  type WhatsappEventType,
  type WhatsappTemplate,
  type WhatsappTemplateMapping,
} from '@/types/messaging';

/** Labels and the mapping form of WhatsApp templates. Approval is only ever displayed. */

export const APPROVAL_LABEL: Readonly<Record<WhatsappApprovalStatus, string>> = {
  APPROVED: 'Approved',
  PENDING: 'Pending approval',
  REJECTED: 'Rejected',
  PAUSED: 'Paused',
};

export const APPROVAL_TEXT: Readonly<Record<WhatsappApprovalStatus, string>> = {
  APPROVED: 'The provider approved this template. It can be used once it is linked and activated.',
  PENDING: 'The provider is still reviewing this template. It cannot be used yet.',
  REJECTED: 'The provider rejected this template. Change it with the provider and refresh.',
  PAUSED: 'The provider paused this template. It cannot be used until the provider resumes it.',
};

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** `{{1}}`, `{{2}}` …: how the provider writes the variables of a template body. */
export const variableToken = (index: number): string => `{{${String(index + 1)}}}`;

export interface MappingValues {
  eventType: string | null;
  /** One entry per template variable, in order; null while not chosen. */
  variables: (string | null)[];
  isActive: boolean;
}

/** The stored mapping, padded or cut to the template's current number of variables. */
export function mappingFrom(template: WhatsappTemplate): MappingValues {
  return {
    eventType: template.eventType,
    variables: Array.from(
      { length: template.variableCount },
      (_, index) => template.variables[index] ?? null,
    ),
    isActive: template.isActive,
  };
}

/** Usability checks before the request; the backend decides whether activation is allowed. */
export function mappingProblems(values: MappingValues, event: WhatsappEventType | undefined) {
  const problems: { eventType?: string; variables: (string | undefined)[] } = {
    variables: values.variables.map(() => undefined),
  };
  if (values.isActive && !values.eventType) {
    problems.eventType = 'Choose the event type this template is used for.';
  }
  const known = new Set(event?.placeholders.map((placeholder) => placeholder.name) ?? []);
  values.variables.forEach((name, index) => {
    if (name === null) {
      if (values.isActive || values.variables.some((other) => other !== null)) {
        problems.variables[index] = 'Choose the value for this variable.';
      }
    } else if (!known.has(name)) {
      problems.variables[index] = 'Not supplied by this event type.';
    }
  });
  return problems;
}

export const hasProblems = (problems: ReturnType<typeof mappingProblems>): boolean =>
  problems.eventType !== undefined || problems.variables.some((issue) => issue !== undefined);

/** An unfinished mapping (some variables not chosen) is saved as "no mapping yet". */
export function toMapping(values: MappingValues): WhatsappTemplateMapping {
  const complete = values.variables.every((name): name is string => name !== null);
  return {
    eventType: values.eventType,
    variables: complete ? (values.variables as string[]) : [],
    isActive: values.isActive,
  };
}

export function mappingFailure(error: unknown): { message: string; issues: string[] } {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'CHANNEL_UNAVAILABLE') {
    return { message: 'WhatsApp is not available in this deployment.', issues: [] };
  }
  switch (apiError.kind) {
    case 'validation':
      return {
        message: 'The server did not accept this mapping.',
        issues: apiError.fieldErrors.map((detail) => detail.issue),
      };
    case 'forbidden':
      return { message: 'You do not have permission to change WhatsApp templates.', issues: [] };
    case 'notFound':
      return { message: 'This template no longer exists. Refresh the list.', issues: [] };
    default:
      return { message: apiError.userMessage, issues: [] };
  }
}

export function syncFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'CHANNEL_UNAVAILABLE') {
    return 'WhatsApp is not available in this deployment.';
  }
  return apiError.kind === 'forbidden'
    ? 'You do not have permission to refresh WhatsApp templates.'
    : 'The templates could not be refreshed from the provider. Please try again.';
}
