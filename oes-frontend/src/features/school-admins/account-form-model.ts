import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolAdminAccount, type SchoolAdminInput } from '@/types/school-admins';
import { email, maxLength, minLength, pattern, required } from '@/utils/validators';

/** Add / edit School Admin form. Usability checks only; the backend validates everything. */

export type AccountValues = {
  name: string;
  email: string;
  mobile: string;
  username: string;
  schoolId: string | null;
};

export const EMPTY_ACCOUNT: AccountValues = {
  name: '',
  email: '',
  mobile: '',
  username: '',
  schoolId: null,
};

const PHONE_PATTERN = /^\+?[\d\s().-]+$/;
const USERNAME_PATTERN = /^[a-z][a-z0-9._-]{2,49}$/;
const MOBILE_MESSAGE = 'Enter a mobile number with 7–15 digits.';

const digits =
  (message: string) =>
  (value: string): string | undefined => {
    const count = value.replace(/\D/g, '').length;
    return value.trim() !== '' && (count < 7 || count > 15) ? message : undefined;
  };

export const ACCOUNT_VALIDATION: ValidationSchema<AccountValues> = {
  name: [
    required('Enter the full name.'),
    (value, values) => minLength(2)(value.trim(), values),
    maxLength(100),
  ],
  email: [required('Enter the email address.'), (value, values) => email()(value.trim(), values)],
  mobile: [
    required('Enter the contact number.'),
    pattern(PHONE_PATTERN, MOBILE_MESSAGE),
    digits(MOBILE_MESSAGE),
  ],
  username: [
    (value, values) =>
      pattern(
        USERNAME_PATTERN,
        '3–50 characters, starting with a letter (a–z, 0–9, ".", "_", "-").',
      )(value.trim().toLowerCase(), values),
  ],
  schoolId: [required('Choose the school.')],
};

export function valuesFromAccount(account: SchoolAdminAccount): AccountValues {
  return {
    name: account.name ?? '',
    email: account.email,
    mobile: account.mobile,
    username: account.username ?? '',
    schoolId: account.school?.id ?? null,
  };
}

export function toInput(values: AccountValues): SchoolAdminInput {
  const username = values.username.trim().toLowerCase();
  return {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    mobile: values.mobile.trim(),
    username: username === '' ? null : username,
    schoolId: values.schoolId ?? '',
  };
}

/** Only what changed, so an edit never re-sends untouched fields. */
export function changedInput(
  values: AccountValues,
  account: SchoolAdminAccount,
): Partial<SchoolAdminInput> {
  const next = toInput(values);
  const before = toInput(valuesFromAccount(account));
  const changes: Partial<SchoolAdminInput> = {};
  for (const key of Object.keys(next) as (keyof SchoolAdminInput)[]) {
    if (next[key] !== before[key]) Object.assign(changes, { [key]: next[key] });
  }
  return changes;
}

/** Field errors from a rejected save (`body.email` → `email`). */
export function accountServerErrors(error: unknown): Partial<Record<keyof AccountValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'SCHOOL_INACTIVE') {
    return { schoolId: 'This school is deactivated. Choose an active school.' };
  }
  if (apiError.kind === 'forbidden') return { schoolId: 'You cannot use this school.' };
  if (apiError.code !== 'ACCOUNT_ALREADY_EXISTS' && apiError.kind !== 'validation') return {};
  const errors: Partial<Record<keyof AccountValues, string>> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    if (field in EMPTY_ACCOUNT) errors[field as keyof AccountValues] = issue;
  }
  if (apiError.code === 'ACCOUNT_ALREADY_EXISTS' && Object.keys(errors).length === 0) {
    errors.email = 'An account already uses these details.';
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'ACCOUNT_ALREADY_EXISTS') {
    return 'Another account already uses this email address, contact number or username.';
  }
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'forbidden':
      return 'You do not have permission to make this change.';
    case 'notFound':
      return 'This account no longer exists.';
    case 'network':
    case 'timeout':
    case 'server':
    case 'rateLimited':
      return apiError.userMessage;
    default:
      return apiError.code === 'SCHOOL_INACTIVE'
        ? 'The chosen school is deactivated.'
        : 'The account could not be saved. Please try again.';
  }
}
