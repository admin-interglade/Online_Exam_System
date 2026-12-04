import { AGE_RANGE, FIELD_LIMITS, GENDERS, MAX_GRADE, MIN_GRADE } from '../auth/index.js';
import type { StudentField } from '../school-students/index.js';

/**
 * The bulk-registration file layout (ADR 0013). One definition drives the downloadable template,
 * header recognition, validation messages and the reports, so they always agree with the
 * single-registration rules (the same `studentFieldsSchema`).
 */

export interface TemplateColumn {
  readonly field: StudentField;
  readonly header: string;
  readonly required: boolean;
  readonly description: string;
  readonly example: string;
  /** Other header spellings recognised (compared after normalization). */
  readonly aliases: readonly string[];
}

export const TEMPLATE_COLUMNS: readonly TemplateColumn[] = [
  {
    field: 'name',
    header: 'Student Name',
    required: true,
    description: `The student's full name as it should appear on certificates. ${String(FIELD_LIMITS.nameMin)}–${String(FIELD_LIMITS.name)} characters.`,
    example: 'Rahul Sharma',
    aliases: ['name', 'full name', 'student full name'],
  },
  {
    field: 'dateOfBirth',
    header: 'Date of Birth',
    required: true,
    description: `Format YYYY-MM-DD, for example 2010-05-15. The student must be ${String(AGE_RANGE.min)}–${String(AGE_RANGE.max)} years old.`,
    example: '2010-05-15',
    aliases: ['dob', 'birth date', 'date of birth yyyy mm dd'],
  },
  {
    field: 'grade',
    header: 'Grade',
    required: true,
    description: `The current grade or class: a whole number from ${String(MIN_GRADE)} to ${String(MAX_GRADE)}.`,
    example: '10',
    aliases: ['class', 'grade class', 'current grade'],
  },
  {
    field: 'gender',
    header: 'Gender',
    required: true,
    description: `One of ${GENDERS.join(', ')}.`,
    example: 'MALE',
    aliases: ['sex'],
  },
  {
    field: 'parentGuardianName',
    header: 'Parent/Guardian Name',
    required: true,
    description: `Name of a parent or guardian. ${String(FIELD_LIMITS.nameMin)}–${String(FIELD_LIMITS.parentGuardianName)} characters.`,
    example: 'Sunil Sharma',
    aliases: ['parent name', 'guardian name', 'parent guardian'],
  },
  {
    field: 'email',
    header: 'Email',
    required: true,
    description:
      'The student’s email address. Used to sign in and to send the activation link; must not belong to another account.',
    example: 'rahul.sharma@example.com',
    aliases: ['email address', 'student email', 'e-mail'],
  },
  {
    field: 'mobile',
    header: 'Mobile Number',
    required: true,
    description: `The student’s mobile number with ${String(FIELD_LIMITS.mobileDigitsMin)}–${String(FIELD_LIMITS.mobileDigitsMax)} digits; may start with + and a country code. Must not belong to another account.`,
    example: '+919876543210',
    aliases: ['mobile', 'phone', 'phone number', 'student mobile'],
  },
  {
    field: 'address',
    header: 'Address',
    required: true,
    description: `Postal address. Up to ${String(FIELD_LIMITS.address)} characters.`,
    example: 'Pune, Maharashtra',
    aliases: ['postal address'],
  },
  {
    field: 'guardianEmail',
    header: 'Guardian Email',
    required: false,
    description: 'Optional. The parent or guardian’s email address.',
    example: 'parent@example.com',
    aliases: ['parent email'],
  },
  {
    field: 'guardianMobile',
    header: 'Guardian Mobile',
    required: false,
    description: 'Optional. The parent or guardian’s mobile number.',
    example: '+919876543211',
    aliases: ['parent mobile', 'guardian mobile number', 'parent mobile number'],
  },
];

/** Extra columns of the failed-rows file: recognised on re-upload, never validated. */
export const ORIGINAL_ROW_HEADER = 'Original Row';
export const ERROR_DETAILS_HEADER = 'Error Details';

/** "Date of Birth (YYYY-MM-DD) *" → "dateofbirth". */
export function normalizeHeader(header: string): string {
  return header
    .replace(/\(.*?\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const FIELD_BY_HEADER: ReadonlyMap<string, StudentField> = new Map(
  TEMPLATE_COLUMNS.flatMap((column) =>
    [column.header, column.field, ...column.aliases].map(
      (name) => [normalizeHeader(name), column.field] as const,
    ),
  ),
);

export type HeaderRole = StudentField | 'originalRow' | 'errorDetails';

/** What a header cell means, or `null` for a column the file may carry but we ignore. */
export function headerRole(header: string): HeaderRole | null {
  const key = normalizeHeader(header);
  if (key === '') return null;
  const field = FIELD_BY_HEADER.get(key);
  if (field) return field;
  if (key === normalizeHeader(ORIGINAL_ROW_HEADER) || key === 'rownumber') return 'originalRow';
  if (key === normalizeHeader(ERROR_DETAILS_HEADER) || key === 'errors') return 'errorDetails';
  return null;
}

export const REQUIRED_FIELDS: readonly StudentField[] = TEMPLATE_COLUMNS.filter(
  (column) => column.required,
).map((column) => column.field);

export const HEADER_BY_FIELD: Readonly<Record<StudentField, string>> = Object.fromEntries(
  TEMPLATE_COLUMNS.map((column) => [column.field, column.header]),
) as Record<StudentField, string>;
