import { type ApiError } from '@/services/api/api-error';
import {
  type ChangeableProfileField,
  type ProfileChange,
  type ProfileChangeRequestStatus,
  type SubmitProfileChangeRequest,
} from '@/types/student-profile';
import { type Tone } from '@/types/ui';
import { formatDisplayDate } from '@/utils/date';

/*
 * The student's profile correction request (oes-backend `SubmitProfileChangeRequest`): any of
 * date of birth, grade and school, plus an optional note. The backend checks the values (date of
 * birth rules, an active school, values that differ from the profile) and decides.
 */

export const MAX_NOTE_LENGTH = 1000;
const MAX_ISSUE_LENGTH = 200;

export const CHANGE_FIELD_LABELS: Readonly<Record<ChangeableProfileField, string>> = {
  dateOfBirth: 'Date of birth',
  grade: 'Grade',
  schoolId: 'School',
};

export const REQUEST_STATUS_TEXT: Readonly<
  Record<ProfileChangeRequestStatus, { label: string; tone: Tone }>
> = {
  PENDING: { label: 'Waiting for review', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export interface ChangeRequestForm {
  dateOfBirth: string | null;
  /** Grade option value ("1".."12"). */
  grade: string | null;
  schoolId: string | null;
  note: string;
}

export type ChangeRequestField = keyof ChangeRequestForm;

export const EMPTY_CHANGE_REQUEST: ChangeRequestForm = {
  dateOfBirth: null,
  grade: null,
  schoolId: null,
  note: '',
};

/** Field errors, plus `form` for a problem with the request as a whole. */
export type ChangeRequestErrors = Partial<Record<ChangeRequestField | 'form', string>>;

export function validateChangeRequest(form: ChangeRequestForm): ChangeRequestErrors {
  const errors: ChangeRequestErrors = {};
  if (!form.dateOfBirth && !form.grade && !form.schoolId) {
    errors.form = 'Choose the correct date of birth, grade or school.';
  }
  if (form.note.trim().length > MAX_NOTE_LENGTH) {
    errors.note = `Use at most ${String(MAX_NOTE_LENGTH)} characters.`;
  }
  return errors;
}

/** Only the fields the student filled in. Call after validation. */
export function changeRequestFrom(form: ChangeRequestForm): SubmitProfileChangeRequest {
  const note = form.note.trim();
  return {
    ...(form.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}),
    ...(form.grade ? { grade: Number(form.grade) } : {}),
    ...(form.schoolId ? { schoolId: form.schoolId } : {}),
    ...(note ? { note } : {}),
  };
}

function valueText(
  field: ChangeableProfileField,
  value: string | number | null,
  label: string | null,
): string {
  if (value === null) return 'Not set';
  if (field === 'schoolId') return label ?? 'A school';
  if (field === 'grade') return `Grade ${String(value)}`;
  return formatDisplayDate(String(value)) || String(value);
}

/** "Grade: Grade 6 → Grade 7". */
export function describeChange(change: ProfileChange): { label: string; from: string; to: string } {
  return {
    label: CHANGE_FIELD_LABELS[change.field],
    from: valueText(change.field, change.current, change.currentLabel),
    to: valueText(change.field, change.requested, change.requestedLabel),
  };
}

/* ---------- Backend errors ---------- */

const FORM_FIELDS: readonly ChangeRequestField[] = ['dateOfBirth', 'grade', 'schoolId', 'note'];

/** Field errors from `error.details`, and one sentence for the request as a whole. */
export function submitErrorsFrom(error: ApiError): ChangeRequestErrors {
  const errors: ChangeRequestErrors = {};
  for (const item of error.fieldErrors) {
    const field = FORM_FIELDS.find((name) => name === item.field);
    if (!field) continue;
    errors[field] =
      item.issue.trim().slice(0, MAX_ISSUE_LENGTH) ||
      'The server did not accept this value. Check it and try again.';
  }
  if (Object.keys(errors).length > 0) {
    errors.form = 'Some values were not accepted. Check the highlighted fields.';
    return errors;
  }
  switch (error.kind) {
    case 'conflict':
      errors.form =
        error.code === 'STUDENT_MERGED'
          ? 'This account was merged into another one and can no longer be changed.'
          : 'You already have a request waiting for review. Wait for the decision before asking again.';
      break;
    case 'validation':
      errors.form =
        'The request was not accepted. Make sure the values you chose differ from your profile.';
      break;
    case 'forbidden':
      errors.form = 'You cannot request profile corrections from this account.';
      break;
    case 'unauthorized':
      errors.form = 'Your session has ended. Sign in again, then send the request.';
      break;
    default:
      errors.form = `The request was not sent. ${error.userMessage}`;
  }
  return errors;
}
