import {
  ageOn,
  buildRegistrationValidation,
  EMPTY_REGISTRATION_FORM,
  normalizeMobile,
  REGISTRATION_LIMITS,
  REGISTRATION_MESSAGES,
  type RegistrationField,
  type RegistrationFormValues,
  serverFieldErrors,
} from '@/features/registration/registration-form-model';
import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import { type Gender, type RegistrationOptions } from '@/types/registration';
import {
  type RegisterSchoolStudentRequest,
  type SchoolStudentOptions,
} from '@/types/school-students';
import { email, maxLength, runValidators, type Validator } from '@/utils/validators';

/**
 * School Admin registration of one student (ADR 0013). It reuses the self-registration form
 * model and sections (same fields, limits and messages) minus what the school decides: the school
 * (the admin's own, shown read-only and never sent) and the password (the student sets it from
 * the activation link). Two optional guardian contact fields are added.
 */

/** The shared sections expect the self-registration options shape. */
export function toRegistrationOptions(options: SchoolStudentOptions): RegistrationOptions {
  return {
    schools: [{ id: options.school.id, name: options.school.name, city: options.school.city }],
    grades: options.grades,
    genders: options.genders,
    ageRange: options.ageRange,
    ageAsOf: options.ageAsOf,
    // No password here: the student chooses one when activating the account.
    passwordPolicy: { minLength: 0, maxLength: 0 },
  };
}

export function initialValues(options: SchoolStudentOptions): RegistrationFormValues {
  // `schoolChoice` is display-only: it keeps the shared "required" rule satisfied, never sent.
  return { ...EMPTY_REGISTRATION_FORM, schoolChoice: options.school.id };
}

/** The self-registration rules for the fields a school enters. */
export function buildSchoolValidation(
  options: SchoolStudentOptions,
): ValidationSchema<RegistrationFormValues> {
  const all = buildRegistrationValidation(toRegistrationOptions(options));
  return {
    name: all.name,
    dateOfBirth: all.dateOfBirth,
    gender: all.gender,
    grade: all.grade,
    parentGuardianName: all.parentGuardianName,
    email: all.email,
    mobile: all.mobile,
    address: all.address,
  };
}

export interface GuardianContacts {
  guardianEmail: string;
  guardianMobile: string;
}

export const EMPTY_GUARDIAN_CONTACTS: GuardianContacts = { guardianEmail: '', guardianMobile: '' };

const MOBILE_CHARACTERS = /^\+?[\d\s().-]+$/;

const optionalMobile: Validator<string> = (value) => {
  const text = value.trim();
  if (text === '') return undefined;
  const digits = normalizeMobile(text).replace('+', '').length;
  return MOBILE_CHARACTERS.test(text) &&
    digits >= REGISTRATION_LIMITS.mobileDigitsMin &&
    digits <= REGISTRATION_LIMITS.mobileDigitsMax
    ? undefined
    : REGISTRATION_MESSAGES.mobileInvalid;
};

const optionalEmail: Validator<string> = (value) =>
  value.trim() === ''
    ? undefined
    : runValidators(
        [email(REGISTRATION_MESSAGES.emailInvalid), maxLength(REGISTRATION_LIMITS.email)],
        value.trim(),
        {},
      );

/** Errors of the optional guardian contact fields (empty is fine). */
export function guardianContactErrors(
  contacts: GuardianContacts,
): Partial<Record<keyof GuardianContacts, string>> {
  const errors: Partial<Record<keyof GuardianContacts, string>> = {};
  const emailError = optionalEmail(contacts.guardianEmail, {});
  const mobileError = optionalMobile(contacts.guardianMobile, {});
  if (emailError) errors.guardianEmail = emailError;
  if (mobileError) errors.guardianMobile = mobileError;
  return errors;
}

/** Trimmed request; `null` if the values are incomplete. No school id, no password. */
export function toSchoolRegisterRequest(
  values: RegistrationFormValues,
  contacts: GuardianContacts,
  options: SchoolStudentOptions,
  requestId: string,
): RegisterSchoolStudentRequest | null {
  const gender = options.genders.find((option) => option.value === values.gender)?.value;
  const grade = Number(values.grade);
  if (!values.dateOfBirth || !gender || values.grade === null || !Number.isInteger(grade)) {
    return null;
  }
  const guardianEmail = contacts.guardianEmail.trim();
  const guardianMobile = normalizeMobile(contacts.guardianMobile);
  return {
    name: values.name.trim(),
    dateOfBirth: values.dateOfBirth,
    grade,
    gender: gender satisfies Gender,
    parentGuardianName: values.parentGuardianName.trim(),
    email: values.email.trim(),
    mobile: normalizeMobile(values.mobile),
    address: values.address.trim(),
    guardianEmail: guardianEmail === '' ? null : guardianEmail,
    guardianMobile: guardianMobile === '' ? null : guardianMobile,
    requestId,
  };
}

/** Whether the student will need guardian consent, from the date of birth (display only). */
export function needsConsent(dateOfBirth: string | null, options: SchoolStudentOptions): boolean {
  return (
    dateOfBirth !== null && ageOn(dateOfBirth, options.ageAsOf) < options.consent.requiredBelowAge
  );
}

/** Field errors for a failed submission, in the shared wording. */
export function schoolServerFieldErrors(
  error: unknown,
  options: SchoolStudentOptions,
): {
  fields: Partial<Record<RegistrationField, string>>;
  guardian: Partial<Record<keyof GuardianContacts, string>>;
} {
  const fields = serverFieldErrors(error, options.ageRange);
  const guardian: Partial<Record<keyof GuardianContacts, string>> = {};
  for (const { field } of normalizeApiError(error).fieldErrors) {
    if (field === 'guardianEmail') guardian.guardianEmail = REGISTRATION_MESSAGES.emailInvalid;
    if (field === 'guardianMobile') guardian.guardianMobile = REGISTRATION_MESSAGES.mobileInvalid;
  }
  return { fields, guardian };
}

/** Summary above the submit button for a failed submission. */
export function schoolRegistrationError(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'conflict':
      return 'An account with these details already exists. Check the highlighted fields.';
    case 'validation':
      return 'Some details need correcting. Check the highlighted fields and submit again.';
    case 'forbidden':
      return 'You cannot register students: your account is not linked to an active school.';
    case 'rateLimited':
      return 'Too many attempts. Wait a moment and try again.';
    case 'network':
    case 'timeout':
      return `${apiError.userMessage} Submitting again will not create a second account.`;
    default:
      return 'The student could not be registered. Please try again in a moment.';
  }
}
