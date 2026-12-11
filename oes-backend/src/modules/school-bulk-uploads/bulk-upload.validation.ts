import {
  checkStudentFields,
  DUPLICATE_MESSAGES,
  type FieldIssue,
  type StudentField,
} from '../school-students/index.js';
import type { CategoryResolution } from '../student-categories/index.js';

import { TEMPLATE_COLUMNS } from './bulk-upload.columns.js';
import { isSampleRow, type ParsedRow } from './bulk-upload.files.js';

/**
 * Row-level validation of a bulk-registration file (ADR 0013). Pure: the caller supplies the
 * identifiers already taken and a category resolver, so the rules are unit-tested without a
 * database. Each row is checked independently with the single-registration rules; then
 * duplicates are found within the file (the first valid row keeps the address) and against
 * existing accounts. Duplicates are skipped at registration, never merged or overwritten.
 */

export type IssueSeverity = 'ERROR' | 'DUPLICATE' | 'WARNING';

export interface RowIssue {
  readonly field: StudentField | 'category' | 'row';
  readonly code: FieldIssue['code'] | 'SAMPLE_ROW' | 'PROCESSING_ERROR';
  readonly message: string;
  readonly severity: IssueSeverity;
}

export type ValidationStatus = 'VALID' | 'INVALID' | 'DUPLICATE';

export interface ValidatedRow {
  readonly rowNumber: number;
  readonly values: ParsedRow['values'];
  readonly originalRow: number | null;
  readonly status: ValidationStatus;
  readonly issues: readonly RowIssue[];
  /** The category the row would get (display only; registration resolves it again). */
  readonly categoryName: string | null;
}

export interface ValidationSummary {
  readonly totalRows: number;
  readonly validRows: number;
  readonly invalidRows: number;
  readonly duplicateRows: number;
  /** Valid rows with a warning (a category to be assigned by an administrator). */
  readonly reviewRows: number;
}

export interface ValidationContext {
  /** Today in the program's time zone (YYYY-MM-DD), for future dates of birth. */
  readonly today: string;
  /** The date ages are counted on: the age cut-off date, or `today` when none is set. */
  readonly asOf: string;
  readonly takenEmails: ReadonlySet<string>;
  readonly takenMobiles: ReadonlySet<string>;
  readonly resolveCategory: (age: number, grade: number) => CategoryResolution;
}

/** Cell text → the values the shared schema expects (grade as a number, gender as a code). */
export function toFieldInput(values: ParsedRow['values']): Record<string, unknown> {
  // Only the template's fields: stored rows also carry bookkeeping such as `originalRow`.
  const input: Record<string, unknown> = {};
  for (const column of TEMPLATE_COLUMNS) {
    const value = values[column.field];
    if (value !== undefined) input[column.field] = value;
  }
  const grade = values.grade?.trim();
  if (grade !== undefined) input.grade = /^\d{1,2}(\.0+)?$/.test(grade) ? Number(grade) : grade;
  if (values.gender !== undefined) {
    input.gender = values.gender
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
  }
  return input;
}

const ERROR = (issue: FieldIssue): RowIssue => ({ ...issue, severity: 'ERROR' });

export function validateRows(
  rows: readonly ParsedRow[],
  context: ValidationContext,
): { rows: ValidatedRow[]; summary: ValidationSummary } {
  const claimedEmails = new Map<string, number>();
  const claimedMobiles = new Map<string, number>();
  const validated = rows.map((row): ValidatedRow => {
    if (isSampleRow(row.values)) {
      return {
        rowNumber: row.rowNumber,
        values: row.values,
        originalRow: row.originalRow,
        status: 'INVALID',
        issues: [
          {
            field: 'row',
            code: 'SAMPLE_ROW',
            message: 'This is the template’s sample row. Delete it.',
            severity: 'ERROR',
          },
        ],
        categoryName: null,
      };
    }
    const checked = checkStudentFields(toFieldInput(row.values), context.today, context.asOf);
    const issues: RowIssue[] = [];
    let categoryName: string | null = null;
    let email: string | null = null;
    let mobile: string | null = null;
    if (!checked.ok) {
      issues.push(...checked.issues.map(ERROR));
    } else {
      email = checked.fields.email;
      mobile = checked.fields.mobile;
      const category = context.resolveCategory(checked.age, checked.fields.grade);
      if (category.status === 'ASSIGNED') {
        categoryName = category.category.name;
      } else if (category.reason === 'NO_MATCHING_CATEGORY') {
        issues.push({
          field: 'category',
          code: 'CATEGORY_NOT_FOUND',
          message:
            'No student category matches this date of birth and grade. Check both values, or ask the Portal Admin about the categories.',
          severity: 'ERROR',
        });
      } else {
        issues.push({
          field: 'category',
          code: 'CATEGORY_AMBIGUOUS',
          message:
            'Several categories match; the student will be registered and a Portal Admin will assign the category.',
          severity: 'WARNING',
        });
      }
    }

    if (email !== null && context.takenEmails.has(email)) {
      issues.push({
        field: 'email',
        code: 'DUPLICATE_EMAIL',
        message: DUPLICATE_MESSAGES.email,
        severity: 'DUPLICATE',
      });
    }
    if (mobile !== null && context.takenMobiles.has(mobile)) {
      issues.push({
        field: 'mobile',
        code: 'DUPLICATE_MOBILE',
        message: DUPLICATE_MESSAGES.mobile,
        severity: 'DUPLICATE',
      });
    }
    const hasErrors = issues.some((issue) => issue.severity === 'ERROR');
    // Only rows that would otherwise be registered claim their email and mobile in the file.
    if (!hasErrors && email !== null && mobile !== null) {
      const firstEmail = claimedEmails.get(email);
      if (firstEmail !== undefined) {
        issues.push({
          field: 'email',
          code: 'DUPLICATE_EMAIL_IN_FILE',
          message: `The same email address is already used on row ${String(firstEmail)} of this file.`,
          severity: 'DUPLICATE',
        });
      }
      const firstMobile = claimedMobiles.get(mobile);
      if (firstMobile !== undefined) {
        issues.push({
          field: 'mobile',
          code: 'DUPLICATE_MOBILE_IN_FILE',
          message: `The same mobile number is already used on row ${String(firstMobile)} of this file.`,
          severity: 'DUPLICATE',
        });
      }
      const duplicate = issues.some((issue) => issue.severity === 'DUPLICATE');
      if (!duplicate) {
        claimedEmails.set(email, row.rowNumber);
        claimedMobiles.set(mobile, row.rowNumber);
      }
    }
    const status: ValidationStatus = hasErrors
      ? 'INVALID'
      : issues.some((issue) => issue.severity === 'DUPLICATE')
        ? 'DUPLICATE'
        : 'VALID';
    return {
      rowNumber: row.rowNumber,
      values: row.values,
      originalRow: row.originalRow,
      status,
      issues,
      categoryName: status === 'VALID' ? categoryName : null,
    };
  });

  const count = (status: ValidationStatus) =>
    validated.filter((row) => row.status === status).length;
  return {
    rows: validated,
    summary: {
      totalRows: validated.length,
      validRows: count('VALID'),
      invalidRows: count('INVALID'),
      duplicateRows: count('DUPLICATE'),
      reviewRows: validated.filter(
        (row) => row.status === 'VALID' && row.issues.some((issue) => issue.severity === 'WARNING'),
      ).length,
    },
  };
}

/** Normalized identifiers of the rows, for one lookup of existing accounts. */
export function identifiersOf(rows: readonly ParsedRow[], today: string) {
  const emails = new Set<string>();
  const mobiles = new Set<string>();
  for (const row of rows) {
    const checked = checkStudentFields(toFieldInput(row.values), today);
    if (checked.ok) {
      emails.add(checked.fields.email);
      mobiles.add(checked.fields.mobile);
    }
  }
  return { emails: [...emails], mobiles: [...mobiles] };
}

/** "Email: An account … ; Grade: …" — one cell for the reports. */
export function issuesText(issues: readonly RowIssue[]): string {
  return issues.map((issue) => issue.message).join(' | ');
}
