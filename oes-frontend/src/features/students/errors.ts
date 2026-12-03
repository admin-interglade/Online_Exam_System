import { normalizeApiError } from '@/services/api/api-error';

/** A sentence for a failed student-management action, never backend wording. */
export function actionFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.code) {
    case 'STUDENT_MERGED':
      return 'This account was merged into another one and can no longer be changed.';
    case 'STUDENT_MERGE_CONFLICT':
      return 'These accounts cannot be merged yet. Resolve the listed conflicts first.';
    case 'CHANGE_REQUEST_DECIDED':
      return 'This request has already been decided. Refresh to see the result.';
    case 'SCHOOL_INACTIVE':
      return 'The chosen school is deactivated. Choose an active school.';
    default:
      break;
  }
  switch (apiError.kind) {
    case 'validation':
      return (
        apiError.fieldErrors[0]?.issue ?? 'Some information is invalid. Check it and try again.'
      );
    case 'forbidden':
      return 'You do not have permission to do this.';
    case 'notFound':
      return 'This record no longer exists.';
    case 'conflict':
      return 'The record changed in the meantime. Refresh and try again.';
    default:
      return apiError.userMessage;
  }
}
