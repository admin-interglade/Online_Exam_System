import { API_ERROR_MESSAGES, normalizeApiError } from '@/services/api/api-error';

export interface Failure {
  readonly title: string;
  readonly message: string;
  /** Backend problems that belong to no field of the form. */
  readonly details: readonly string[];
  /** The template on the server differs from what the screen shows: read it again. */
  readonly reload: boolean;
  /** The reload must not overwrite the form silently; the administrator loads it. */
  readonly conflict: boolean;
}

export type TemplateAction = 'save' | 'validate' | 'publish' | 'version';

const TITLE: Readonly<Record<TemplateAction, string>> = {
  save: 'Draft not saved',
  validate: 'Template not validated',
  publish: 'Template not published',
  version: 'New version not created',
};

/**
 * Screen copy for a failed save, validation, publication or new version. Backend text is not
 * shown here; field-level details are mapped separately (`serverErrors`).
 */
export function describeFailure(error: unknown, action: TemplateAction): Failure {
  const apiError = normalizeApiError(error);
  const base = { title: TITLE[action], details: [], reload: false, conflict: false };
  const kept = action === 'save' ? ' Your entries are still in the form.' : '';

  if (apiError.code === 'EXAM_TEMPLATE_NOT_PUBLISHABLE') {
    return {
      ...base,
      message:
        'The server checked the question bank again and found problems, so the version is still a draft. The validation results below show what is missing.',
      reload: true,
    };
  }
  if (apiError.code === 'EXAM_TEMPLATE_LOCKED') {
    return {
      ...base,
      message:
        'This version has been published and is locked. Load the latest version; changes need a new version.',
      reload: true,
      conflict: true,
    };
  }
  switch (apiError.kind) {
    case 'conflict':
      return {
        ...base,
        message:
          action === 'version'
            ? 'This template already has a draft version. The latest version has been loaded.'
            : 'This template was changed by someone else. Load the latest version before continuing; your unsaved entries will be replaced.',
        reload: true,
        conflict: action !== 'version',
      };
    case 'validation':
      return {
        ...base,
        message: `Some values were not accepted. Review the highlighted fields.${kept}`,
      };
    case 'unauthorized':
      return { ...base, message: `Your session has ended. Sign in again to continue.${kept}` };
    case 'forbidden':
      return { ...base, message: 'You do not have permission to change exam templates.' };
    case 'notFound':
      return { ...base, message: 'This template no longer exists.' };
    default:
      return { ...base, message: `${API_ERROR_MESSAGES[apiError.kind]}${kept}` };
  }
}
