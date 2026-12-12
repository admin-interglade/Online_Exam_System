/**
 * Registration rules (OES-33). Pure functions and allowlists, so they are unit-tested
 * without a database and published to the frontend through `GET /auth/registration-options`.
 *
 * ASSUMPTIONS (to confirm with the product owner; each is a single constant to change):
 * - Grades are 1–12.
 * - Gender values are MALE, FEMALE, OTHER and PREFER_NOT_TO_SAY.
 * - A self-registering student is 4–18 years old (a sanity bound; category rules decide
 *   eligibility).
 * - Age is counted on the organization's age cut-off date (System Settings,
 *   `registration.age-cutoff-date`), or on today's date in India Standard Time when none is set
 *   (`age-basis.ts`). Ages outside every category are flagged for admin review, not rejected.
 */

export const ACCOUNT_STATUSES = ['PENDING_PAYMENT', 'ACTIVE', 'SUSPENDED', 'DISABLED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const GRADES = Array.from({ length: 12 }, (_, index) => index + 1);
export const MIN_GRADE = 1;
export const MAX_GRADE = 12;

export const GENDERS = ['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'] as const;
export type Gender = (typeof GENDERS)[number];

export const GENDER_LABELS: Readonly<Record<Gender, string>> = {
  MALE: 'Male',
  FEMALE: 'Female',
  OTHER: 'Other',
  PREFER_NOT_TO_SAY: 'Prefer not to say',
};

export const AGE_RANGE = { min: 4, max: 18 } as const;

export const REGISTRATION_TIME_ZONE = 'Asia/Kolkata';

export const FIELD_LIMITS = {
  nameMin: 2,
  name: 100,
  parentGuardianName: 100,
  schoolNameOther: 200,
  address: 500,
  /** Characters as typed, including spaces and separators. */
  mobileInput: 20,
  mobileDigitsMin: 7,
  mobileDigitsMax: 15,
} as const;

const MOBILE_CHARACTERS = /^\+?[\d\s().-]+$/;
const MOBILE_SEPARATORS = /[\s().-]/g;

/** "+91 98765-43210" → "+919876543210". The stored, unique form of a mobile number. */
export function normalizeMobile(value: string): string {
  return value.trim().replace(MOBILE_SEPARATORS, '');
}

/** True for 7–15 digits with an optional leading "+" and common separators. */
export function isValidMobile(value: string): boolean {
  const text = value.trim();
  if (!MOBILE_CHARACTERS.test(text)) return false;
  const digits = normalizeMobile(text).replace('+', '').length;
  return digits >= FIELD_LIMITS.mobileDigitsMin && digits <= FIELD_LIMITS.mobileDigitsMax;
}

/** Today's calendar date ("YYYY-MM-DD") in `timeZone`. */
export function todayInTimeZone(now: Date, timeZone: string = REGISTRATION_TIME_ZONE): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function parts(isoDate: string): [number, number, number] {
  const [year = 0, month = 0, day = 0] = isoDate.split('-').map(Number);
  return [year, month, day];
}

/** Whole years between `dateOfBirth` and `today` (both ISO dates). Leap-day births turn a year older on 1 March in non-leap years. */
export function calculateAge(dateOfBirth: string, today: string): number {
  const [birthYear, birthMonth, birthDay] = parts(dateOfBirth);
  const [year, month, day] = parts(today);
  const hadBirthday = month > birthMonth || (month === birthMonth && day >= birthDay);
  return year - birthYear - (hadBirthday ? 0 : 1);
}

export type DateOfBirthIssue = 'IN_FUTURE' | 'TOO_YOUNG' | 'TOO_OLD';

/**
 * Validates a well-formed ISO date of birth: not after `today`, and an age counted on `asOf`
 * (the age cut-off date; today when none is set) inside the allowed range.
 */
export function checkDateOfBirth(
  dateOfBirth: string,
  today: string,
  asOf: string = today,
): { ok: true; age: number } | { ok: false; issue: DateOfBirthIssue } {
  // ISO dates compare correctly as strings.
  if (dateOfBirth > today) return { ok: false, issue: 'IN_FUTURE' };
  const age = calculateAge(dateOfBirth, asOf);
  if (age < AGE_RANGE.min) return { ok: false, issue: 'TOO_YOUNG' };
  if (age > AGE_RANGE.max) return { ok: false, issue: 'TOO_OLD' };
  return { ok: true, age };
}

export const DATE_OF_BIRTH_MESSAGES: Readonly<Record<DateOfBirthIssue, string>> = {
  IN_FUTURE: 'Date of birth cannot be in the future.',
  TOO_YOUNG: `Students must be at least ${AGE_RANGE.min} years old to register.`,
  TOO_OLD: `Students must be ${AGE_RANGE.max} years old or younger to register.`,
};
