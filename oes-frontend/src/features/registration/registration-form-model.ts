import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type Gender,
  type RegisterStudentRequest,
  type RegistrationOptions,
} from '@/types/registration';
import { type Option } from '@/types/ui';
import { addDays, parseDisplayDate, todayIso, toIsoDate } from '@/utils/date';
import { email, maxLength, minLength, required, type Validator } from '@/utils/validators';

/** Select value for "my school is not listed". Not a valid UUID, so it can't clash with an id. */
export const OTHER_SCHOOL = 'other';

export type RegistrationFormValues = {
  name: string;
  dateOfBirth: string | null;
  gender: string | null;
  grade: string | null;
  /** A school id, OTHER_SCHOOL, or null. */
  schoolChoice: string | null;
  schoolNameOther: string;
  parentGuardianName: string;
  email: string;
  mobile: string;
  address: string;
  password: string;
  confirmPassword: string;
};

export type RegistrationField = keyof RegistrationFormValues;

export const EMPTY_REGISTRATION_FORM: RegistrationFormValues = {
  name: '',
  dateOfBirth: null,
  gender: null,
  grade: null,
  schoolChoice: null,
  schoolNameOther: '',
  parentGuardianName: '',
  email: '',
  mobile: '',
  address: '',
  password: '',
  confirmPassword: '',
};

/** Lengths after trimming. KEEP IN SYNC with oes-backend `registration.rules.ts` FIELD_LIMITS. */
export const REGISTRATION_LIMITS = {
  nameMin: 2,
  name: 100,
  parentGuardianName: 100,
  schoolNameOther: 200,
  address: 500,
  email: 254,
  mobile: 20,
  mobileDigitsMin: 7,
  mobileDigitsMax: 15,
} as const;

export const REGISTRATION_MESSAGES = {
  nameRequired: "Enter the student's full name.",
  nameTooShort: `Name must be at least ${REGISTRATION_LIMITS.nameMin} characters.`,
  dobRequired: 'Enter the date of birth.',
  dobInvalid: 'Enter a real date of birth in the format shown.',
  dobInFuture: "Date of birth can't be in the future.",
  ageOutOfRange: (min: number, max: number) =>
    `Students must be ${min} to ${max} years old to register.`,
  genderRequired: 'Select a gender.',
  gradeRequired: 'Select the current grade.',
  schoolRequired: 'Select your school, or choose "My school is not listed".',
  schoolNotListed: 'Select a school from the list. The list may have changed, so check it again.',
  schoolNameRequired: 'Enter the name of your school.',
  parentRequired: "Enter a parent or guardian's name.",
  parentTooShort: `Name must be at least ${REGISTRATION_LIMITS.nameMin} characters.`,
  emailRequired: 'Enter an email address.',
  emailInvalid: 'Enter a valid email address, like name@example.com.',
  emailTaken: 'An account with this email address already exists. Use a different email address.',
  mobileRequired: 'Enter a mobile number.',
  mobileInvalid: `Enter a mobile number with ${REGISTRATION_LIMITS.mobileDigitsMin} to ${REGISTRATION_LIMITS.mobileDigitsMax} digits. You can start with + and a country code.`,
  mobileTaken: 'An account with this mobile number already exists. Use a different number.',
  addressRequired: 'Enter your address.',
  passwordRequired: 'Create a password.',
  passwordTooShort: (min: number) => `Use at least ${min} characters.`,
  confirmRequired: 'Re-enter your password.',
  confirmMismatch: "Passwords don't match.",
  fieldRejected: 'Check this entry.',
} as const;

/**
 * Whole years from an ISO date of birth to `today` (pass the published `ageAsOf`, the age cut-off
 * date, to match the server). For display only; the server decides.
 */
export function ageOn(dateOfBirth: string, today: string = todayIso()): number {
  const [birthYear = 0, birthMonth = 0, birthDay = 0] = dateOfBirth.split('-').map(Number);
  const [year = 0, month = 0, day = 0] = today.split('-').map(Number);
  const hadBirthday = month > birthMonth || (month === birthMonth && day >= birthDay);
  return year - birthYear - (hadBirthday ? 0 : 1);
}

/** The date `years` before `isoDate`; 29 February becomes 28 February in a non-leap year. */
function yearsBefore(isoDate: string, years: number): Date {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map(Number);
  const lastDay = new Date(year - years, month, 0).getDate();
  return new Date(year - years, month - 1, Math.min(day, lastDay));
}

/** The age rules the backend publishes: the allowed range and the date ages are counted on. */
export type AgeRules = Pick<RegistrationOptions, 'ageRange' | 'ageAsOf'>;

/**
 * Earliest and latest dates of birth that give an age inside `ageRange` on `ageAsOf` (the age
 * cut-off date), matching `ageOn`, and never after `today`. Used to limit the date picker; the
 * validator and the server still check the age.
 */
export function dateOfBirthBounds(
  { ageRange, ageAsOf }: AgeRules,
  today: string = todayIso(),
): { min: string; max: string } {
  // Born on the (max + 1)th-birthday cut-off is one year too old; the next day is not.
  const youngest = toIsoDate(yearsBefore(ageAsOf, ageRange.min));
  return {
    min: toIsoDate(addDays(yearsBefore(ageAsOf, ageRange.max + 1), 1)),
    max: youngest < today ? youngest : today,
  };
}

/** Problem with the text typed in the date field, which the picker does not commit. */
export type DateTextIssue = 'invalid' | 'future' | 'age' | null;

export function getDateTextIssue(text: string, rules?: AgeRules): DateTextIssue {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const iso = parseDisplayDate(trimmed);
  if (!iso) return 'invalid';
  if (iso > todayIso()) return 'future';
  if (rules) {
    const age = ageOn(iso, rules.ageAsOf);
    if (age < rules.ageRange.min || age > rules.ageRange.max) return 'age';
  }
  return null;
}

export function dateTextIssueMessage(
  issue: DateTextIssue,
  ageRange?: RegistrationOptions['ageRange'],
): string | undefined {
  if (issue === 'invalid') return REGISTRATION_MESSAGES.dobInvalid;
  if (issue === 'future') return REGISTRATION_MESSAGES.dobInFuture;
  if (issue === 'age' && ageRange) {
    return REGISTRATION_MESSAGES.ageOutOfRange(ageRange.min, ageRange.max);
  }
  return undefined;
}

const MOBILE_CHARACTERS = /^\+?[\d\s().-]+$/;
const MOBILE_SEPARATORS = /[\s().-]/g;

/** "+91 98765-43210" → "+919876543210", the form the backend stores. */
export function normalizeMobile(value: string): string {
  return value.trim().replace(MOBILE_SEPARATORS, '');
}

/**
 * Drops characters a mobile number can't contain as they are typed or pasted: keeps digits,
 * spaces, ( ) . - and a "+" only as the first visible character.
 */
export function sanitizeMobileInput(value: string): string {
  const cleaned = value.replace(/[^\d\s().+-]/g, '');
  const firstVisible = cleaned.search(/\S/);
  return cleaned.replace(/\+/g, (plus, offset: number) => (offset === firstVisible ? plus : ''));
}

const mobile: Validator<string> = (value) => {
  const text = value.trim();
  if (text === '') return undefined;
  const digits = normalizeMobile(text).replace('+', '').length;
  const valid =
    MOBILE_CHARACTERS.test(text) &&
    digits >= REGISTRATION_LIMITS.mobileDigitsMin &&
    digits <= REGISTRATION_LIMITS.mobileDigitsMax;
  return valid ? undefined : REGISTRATION_MESSAGES.mobileInvalid;
};

/** Runs a validator on the trimmed text, because that is what gets sent. */
const trimmed =
  (validator: Validator<string>): Validator<string> =>
  (value, values) =>
    validator(value.trim(), values);

/** Builds client-side validation from the limits the backend publishes. */
export function buildRegistrationValidation(
  options: Pick<RegistrationOptions, 'ageRange' | 'ageAsOf' | 'passwordPolicy'>,
): ValidationSchema<RegistrationFormValues> {
  const { ageRange, ageAsOf, passwordPolicy } = options;
  const dateOfBirth: Validator<string | null> = (value) => {
    if (!value) return undefined;
    if (value > todayIso()) return REGISTRATION_MESSAGES.dobInFuture;
    const age = ageOn(value, ageAsOf);
    return age < ageRange.min || age > ageRange.max
      ? REGISTRATION_MESSAGES.ageOutOfRange(ageRange.min, ageRange.max)
      : undefined;
  };
  const schoolNameOther: Validator<string, RegistrationFormValues> = (value, values) =>
    values.schoolChoice === OTHER_SCHOOL && value.trim() === ''
      ? REGISTRATION_MESSAGES.schoolNameRequired
      : undefined;
  const confirmPassword: Validator<string, RegistrationFormValues> = (value, values) =>
    value !== '' && value !== values.password ? REGISTRATION_MESSAGES.confirmMismatch : undefined;

  return {
    name: [
      required(REGISTRATION_MESSAGES.nameRequired),
      trimmed(minLength(REGISTRATION_LIMITS.nameMin, REGISTRATION_MESSAGES.nameTooShort)),
      trimmed(maxLength(REGISTRATION_LIMITS.name)),
    ],
    dateOfBirth: [required(REGISTRATION_MESSAGES.dobRequired), dateOfBirth],
    gender: [required(REGISTRATION_MESSAGES.genderRequired)],
    grade: [required(REGISTRATION_MESSAGES.gradeRequired)],
    schoolChoice: [required(REGISTRATION_MESSAGES.schoolRequired)],
    schoolNameOther: [schoolNameOther, trimmed(maxLength(REGISTRATION_LIMITS.schoolNameOther))],
    parentGuardianName: [
      required(REGISTRATION_MESSAGES.parentRequired),
      trimmed(minLength(REGISTRATION_LIMITS.nameMin, REGISTRATION_MESSAGES.parentTooShort)),
      trimmed(maxLength(REGISTRATION_LIMITS.parentGuardianName)),
    ],
    email: [
      required(REGISTRATION_MESSAGES.emailRequired),
      trimmed(email(REGISTRATION_MESSAGES.emailInvalid)),
      trimmed(maxLength(REGISTRATION_LIMITS.email)),
    ],
    mobile: [required(REGISTRATION_MESSAGES.mobileRequired), mobile],
    address: [
      required(REGISTRATION_MESSAGES.addressRequired),
      trimmed(maxLength(REGISTRATION_LIMITS.address)),
    ],
    // Passwords are never trimmed: every character counts.
    password: [
      (value) => (value === '' ? REGISTRATION_MESSAGES.passwordRequired : undefined),
      minLength(
        passwordPolicy.minLength,
        REGISTRATION_MESSAGES.passwordTooShort(passwordPolicy.minLength),
      ),
      maxLength(passwordPolicy.maxLength),
    ],
    confirmPassword: [
      (value) => (value === '' ? REGISTRATION_MESSAGES.confirmRequired : undefined),
      confirmPassword,
    ],
  };
}

export function toSchoolOptions(options: RegistrationOptions): Option[] {
  return [
    ...options.schools.map(({ id, name, city }) => ({
      value: id,
      label: city ? `${name}, ${city}` : name,
    })),
    { value: OTHER_SCHOOL, label: 'My school is not listed' },
  ];
}

/** Converts validated values into the trimmed request; `null` if they are incomplete. */
export function toRegisterRequest(
  values: RegistrationFormValues,
  options: Pick<RegistrationOptions, 'genders' | 'ageAsOf'>,
): RegisterStudentRequest | null {
  const gender = options.genders.find((option) => option.value === values.gender)?.value;
  const grade = Number(values.grade);
  if (!values.dateOfBirth || !gender || !values.schoolChoice || !Number.isInteger(grade)) {
    return null;
  }
  const isOther = values.schoolChoice === OTHER_SCHOOL;
  return {
    name: values.name.trim(),
    dateOfBirth: values.dateOfBirth,
    age: ageOn(values.dateOfBirth, options.ageAsOf),
    grade,
    gender: gender satisfies Gender,
    schoolId: isOther ? null : values.schoolChoice,
    schoolNameOther: isOther ? values.schoolNameOther.trim() : null,
    parentGuardianName: values.parentGuardianName.trim(),
    email: values.email.trim(),
    mobile: normalizeMobile(values.mobile),
    address: values.address.trim(),
    password: values.password,
  };
}

/** Backend request field → form field. */
const SERVER_FIELDS: Readonly<Record<string, RegistrationField>> = {
  name: 'name',
  dateOfBirth: 'dateOfBirth',
  age: 'dateOfBirth',
  grade: 'grade',
  gender: 'gender',
  schoolId: 'schoolChoice',
  schoolNameOther: 'schoolNameOther',
  parentGuardianName: 'parentGuardianName',
  email: 'email',
  mobile: 'mobile',
  address: 'address',
  password: 'password',
};

/**
 * Field errors to show for a failed submission, in our own words (backend text is never
 * shown verbatim). Empty when the failure was not about specific fields.
 */
export function serverFieldErrors(
  error: unknown,
  ageRange: RegistrationOptions['ageRange'],
): Partial<Record<RegistrationField, string>> {
  const apiError = normalizeApiError(error);
  const result: Partial<Record<RegistrationField, string>> = {};
  for (const { field: serverField } of apiError.fieldErrors) {
    const field = SERVER_FIELDS[serverField];
    if (!field || result[field]) continue;
    if (apiError.kind === 'conflict') {
      if (field === 'email') result.email = REGISTRATION_MESSAGES.emailTaken;
      if (field === 'mobile') result.mobile = REGISTRATION_MESSAGES.mobileTaken;
    } else if (field === 'dateOfBirth') {
      result.dateOfBirth = REGISTRATION_MESSAGES.ageOutOfRange(ageRange.min, ageRange.max);
    } else if (field === 'schoolChoice') {
      result.schoolChoice = REGISTRATION_MESSAGES.schoolNotListed;
    } else {
      result[field] = REGISTRATION_MESSAGES.fieldRejected;
    }
  }
  return result;
}

/** Summary shown above the submit button for a failed submission. */
export function registrationErrorMessage(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'conflict':
      return 'An account with these details already exists. Check the highlighted fields.';
    case 'validation':
      return 'Some details need correcting. Check the highlighted fields and submit again.';
    case 'rateLimited':
      return 'Too many registration attempts from this network. Please wait a few minutes and try again.';
    case 'server':
      return apiError.code === 'SERVICE_UNAVAILABLE'
        ? 'Registration is not open yet. Please try again later.'
        : apiError.userMessage;
    case 'network':
    case 'timeout':
      return apiError.userMessage;
    default:
      return 'We could not complete your registration. Please try again in a moment.';
  }
}
