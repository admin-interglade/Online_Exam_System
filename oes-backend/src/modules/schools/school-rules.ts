import { randomInt } from 'node:crypto';

/**
 * School onboarding reference data and rules (ADR 0008). Pure, so they are unit-tested alone.
 * The lists are served by `GET /schools/options`; the frontend never hardcodes them.
 */

/** Boards / affiliations. `CISCE` is the ICSE / ISC council. Matches `ck_schools_board`. */
export const SCHOOL_BOARDS = [
  { code: 'CBSE', name: 'CBSE' },
  { code: 'CISCE', name: 'CISCE (ICSE / ISC)' },
  { code: 'STATE_BOARD', name: 'State board' },
  { code: 'IB', name: 'International Baccalaureate (IB)' },
  { code: 'CAMBRIDGE', name: 'Cambridge (IGCSE)' },
  { code: 'NIOS', name: 'NIOS' },
  { code: 'OTHER', name: 'Other' },
] as const;

export type SchoolBoard = (typeof SCHOOL_BOARDS)[number]['code'];
export const SCHOOL_BOARD_CODES = SCHOOL_BOARDS.map((board) => board.code) as [
  SchoolBoard,
  ...SchoolBoard[],
];

/** Indian states and union territories (the platform operates in India). */
export const INDIAN_STATES = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
] as const;

export type IndianState = (typeof INDIAN_STATES)[number];
export const INDIAN_STATE_NAMES = [...INDIAN_STATES] as [IndianState, ...IndianState[]];

/** Grades a school can offer. The same range students register with (1–12). */
export const SCHOOL_GRADES = Array.from({ length: 12 }, (_, index) => index + 1);

export const SCHOOL_STATUSES = ['ACTIVE', 'DEACTIVATED'] as const;
export type SchoolStatus = (typeof SCHOOL_STATUSES)[number];

export const SCHOOL_FIELD_LIMITS = {
  name: 200,
  address: 500,
  city: 100,
  contactPerson: 100,
  phoneInput: 20,
  codeMin: 3,
  codeMax: 20,
} as const;

/** Upper case letters, digits and hyphens, starting with a letter or digit. */
export const SCHOOL_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,19}$/;

/** Codes are compared and stored upper case: " sch-12 " → "SCH-12". */
export function normalizeSchoolCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/** No 0/O, 1/I: the code is read aloud and typed from paper. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GENERATED_CODE_LENGTH = 6;

/** A random candidate like `SCH-7KQ2MX`. Uniqueness is enforced by the database index. */
export function generateSchoolCode(): string {
  let suffix = '';
  for (let index = 0; index < GENERATED_CODE_LENGTH; index += 1) {
    suffix += CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length));
  }
  return `SCH-${suffix}`;
}

/** Logo files: raster images only (SVG can carry scripts). Checked by magic bytes. */
export const LOGO_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type LogoContentType = (typeof LOGO_CONTENT_TYPES)[number];

/** Sorted, de-duplicated grades. */
export function normalizeGrades(grades: readonly number[]): number[] {
  return [...new Set(grades)].sort((left, right) => left - right);
}

/** `%`, `_` and `\` are literal in a search term. */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

const PHONE_CHARACTERS = /^\+?[\d\s().-]+$/;
const PHONE_SEPARATORS = /[\s().-]/g;

/** Landline or mobile: 7–15 digits, an optional leading "+", common separators. */
export function isValidSchoolPhone(raw: string): boolean {
  if (!PHONE_CHARACTERS.test(raw.trim())) return false;
  const digits = raw.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}

/** "+91 80 2345-6789" → "+918023456789". The stored form. */
export function normalizeSchoolPhone(raw: string): string {
  return raw.trim().replace(PHONE_SEPARATORS, '');
}
