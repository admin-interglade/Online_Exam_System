import {
  normalizeMobile,
  REGISTRATION_LIMITS,
  REGISTRATION_MESSAGES,
} from '@/features/registration/registration-form-model';
import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import { type CompetitionRegistrationRequest } from '@/types/competition-registration';
import { type StudentProfile } from '@/types/student-profile';
import { email, maxLength, minLength, required, type Validator } from '@/utils/validators';

/**
 * Competition registration form: what the student confirms or enters to enroll in an exam.
 * Identity (name, date of birth, grade, school) is read-only from the profile; contact details
 * and the address are prefilled from it and may be corrected for this registration.
 */
export type EnrollmentFormValues = {
  parentGuardianName: string;
  email: string;
  mobile: string;
  addressLine: string;
  city: string;
  region: string;
  postalCode: string;
};

export type EnrollmentField = keyof EnrollmentFormValues;

export const ENROLLMENT_LIMITS = {
  addressLine: 300,
  city: 80,
  region: 80,
  postalCode: 10,
} as const;

export const ENROLLMENT_MESSAGES = {
  addressLineRequired: 'Enter your street address.',
  cityRequired: 'Enter your city.',
  regionRequired: 'Enter your state or region.',
  postalCodeRequired: 'Enter your PIN or postal code.',
  postalCodeInvalid: 'Enter a PIN or postal code of 3 to 10 letters or digits.',
  fieldRejected: 'Check this entry.',
} as const;

/** The three steps and the fields each one owns (step 1 also shows the profile summary). */
export const ENROLLMENT_STEPS = [
  { id: 'student', title: 'Student Details', fields: ['parentGuardianName'] },
  { id: 'contact', title: 'Contact Details', fields: ['email', 'mobile'] },
  {
    id: 'address',
    title: 'Address & Location',
    fields: ['addressLine', 'city', 'region', 'postalCode'],
  },
] as const satisfies ReadonlyArray<{
  id: string;
  title: string;
  fields: readonly EnrollmentField[];
}>;

export const ENROLLMENT_FIELDS: readonly EnrollmentField[] = ENROLLMENT_STEPS.flatMap(
  (step) => step.fields,
);

/** Index of the step that owns a field. */
export function stepOfField(field: EnrollmentField): number {
  const index = ENROLLMENT_STEPS.findIndex((step) =>
    (step.fields as readonly EnrollmentField[]).includes(field),
  );
  return Math.max(index, 0);
}

/**
 * Starting values from the profile. The profile keeps one free-text address, which goes into
 * the street field; the student adds the city, state and PIN.
 */
export function initialEnrollmentValues(profile: StudentProfile | undefined): EnrollmentFormValues {
  return {
    parentGuardianName: profile?.contact.parentGuardianName ?? '',
    email: profile?.contact.email ?? '',
    mobile: profile?.contact.mobile ?? '',
    addressLine: profile?.address ?? '',
    city: '',
    region: '',
    postalCode: '',
  };
}

const MOBILE_CHARACTERS = /^\+?[\d\s().-]+$/;
const POSTAL_CODE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,8}[A-Za-z0-9]$/;

const mobile: Validator<string> = (value) => {
  const text = value.trim();
  if (text === '') return undefined;
  const digits = normalizeMobile(text).replace('+', '').length;
  return MOBILE_CHARACTERS.test(text) &&
    digits >= REGISTRATION_LIMITS.mobileDigitsMin &&
    digits <= REGISTRATION_LIMITS.mobileDigitsMax
    ? undefined
    : REGISTRATION_MESSAGES.mobileInvalid;
};

const postalCode: Validator<string> = (value) => {
  const text = value.trim();
  return text === '' || POSTAL_CODE.test(text) ? undefined : ENROLLMENT_MESSAGES.postalCodeInvalid;
};

/** Runs a validator on the trimmed text, because that is what gets sent. */
const trimmed =
  (validator: Validator<string>): Validator<string> =>
  (value, values) =>
    validator(value.trim(), values);

/** Fast feedback only: the backend re-validates everything and decides eligibility. */
export const ENROLLMENT_VALIDATION: ValidationSchema<EnrollmentFormValues> = {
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
  addressLine: [
    required(ENROLLMENT_MESSAGES.addressLineRequired),
    trimmed(maxLength(ENROLLMENT_LIMITS.addressLine)),
  ],
  city: [required(ENROLLMENT_MESSAGES.cityRequired), trimmed(maxLength(ENROLLMENT_LIMITS.city))],
  region: [
    required(ENROLLMENT_MESSAGES.regionRequired),
    trimmed(maxLength(ENROLLMENT_LIMITS.region)),
  ],
  postalCode: [required(ENROLLMENT_MESSAGES.postalCodeRequired), postalCode],
};

export function toEnrollmentRequest(values: EnrollmentFormValues): CompetitionRegistrationRequest {
  return {
    parentGuardianName: values.parentGuardianName.trim(),
    email: values.email.trim(),
    mobile: normalizeMobile(values.mobile),
    address: {
      line: values.addressLine.trim(),
      city: values.city.trim(),
      region: values.region.trim(),
      postalCode: values.postalCode.trim(),
    },
  };
}

/** Backend request field → form field. */
const SERVER_FIELDS: Readonly<Record<string, EnrollmentField>> = {
  parentGuardianName: 'parentGuardianName',
  email: 'email',
  mobile: 'mobile',
  address: 'addressLine',
  'address.line': 'addressLine',
  'address.city': 'city',
  'address.region': 'region',
  'address.postalCode': 'postalCode',
};

/** Field errors for a rejected submission, in our own words (backend text is never shown). */
export function enrollmentFieldErrors(error: unknown): Partial<Record<EnrollmentField, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.kind !== 'validation') return {};
  const result: Partial<Record<EnrollmentField, string>> = {};
  for (const { field } of apiError.fieldErrors) {
    const target = SERVER_FIELDS[field];
    if (target && !result[target]) result[target] = ENROLLMENT_MESSAGES.fieldRejected;
  }
  return result;
}

/** What went wrong with a submission, for the alert above the buttons. */
export function enrollmentErrorMessage(error: unknown): {
  title: string;
  body: string;
  alreadyRegistered: boolean;
} {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'conflict':
      return {
        title: 'You are already registered',
        body: 'You already have a registration for this competition. Continue to payment to complete it, or check your dashboard.',
        alreadyRegistered: true,
      };
    case 'validation':
      return {
        title: 'Registration was not completed',
        body: 'Some details need correcting. Check the highlighted fields and try again.',
        alreadyRegistered: false,
      };
    case 'notFound':
      return {
        title: 'Registration is not available',
        body: 'Online registration for this competition is not open yet. Please try again later.',
        alreadyRegistered: false,
      };
    case 'forbidden':
      return {
        title: 'You cannot register for this competition',
        body: 'This competition is not open to your account. Contact support if you think this is wrong.',
        alreadyRegistered: false,
      };
    default:
      return {
        title: 'Registration was not completed',
        body: apiError.userMessage,
        alreadyRegistered: false,
      };
  }
}
