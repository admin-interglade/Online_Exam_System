import { type ApiError } from '@/services/api/api-error';
import {
  type CategoryStatus,
  type CreateCategoryInput,
  type StudentCategory,
  type UpdateCategoryInput,
} from '@/types/student-categories';
import { type Option, type Tone } from '@/types/ui';

import { type FieldErrors, formatDate, isCalendarDate } from './category-model';

/*
 * The category form: state, quick client checks that mirror oes-backend
 * `student-category-management.schemas.ts`, and the request built from it. The backend
 * re-validates everything (including overlap with other active categories) and decides.
 */

export const MAX_CATEGORY_AGE = 100;
export const MAX_CATEGORY_PRIORITY = 1000;
export const DEFAULT_CATEGORY_PRIORITY = 100;
const MAX_NAME_LENGTH = 100;
const MAX_ISSUE_LENGTH = 200;
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,49}$/;

/** Grades the platform supports (1 to 12). */
export const GRADE_OPTIONS: readonly Option[] = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: `Grade ${String(index + 1)}`,
}));

export const CATEGORY_STATUS_TEXT: Readonly<Record<CategoryStatus, { label: string; tone: Tone }>> =
  {
    ACTIVE: { label: 'Active', tone: 'success' },
    INACTIVE: { label: 'Inactive', tone: 'neutral' },
  };

export interface CategoryForm {
  name: string;
  /** Create only; generated from the name when left empty. */
  code: string;
  minAge: string;
  maxAge: string;
  /** Selected grades as option values ("1".."12"). */
  grades: string[];
  ageCutoffDate: string | null;
  priority: string;
  /** Create only; status has its own actions afterwards. */
  active: boolean;
}

export type CategoryField = keyof CategoryForm;

const CATEGORY_FIELDS: readonly CategoryField[] = [
  'name',
  'code',
  'minAge',
  'maxAge',
  'grades',
  'ageCutoffDate',
  'priority',
  'active',
];

export function categoryFormFrom(category: StudentCategory | null): CategoryForm {
  if (!category) {
    return {
      name: '',
      code: '',
      minAge: '',
      maxAge: '',
      grades: [],
      ageCutoffDate: null,
      priority: String(DEFAULT_CATEGORY_PRIORITY),
      active: true,
    };
  }
  return {
    name: category.name,
    code: category.code,
    minAge: String(category.minAge),
    maxAge: String(category.maxAge),
    grades: category.grades.map(String),
    ageCutoffDate: category.ageCutoffDate,
    priority: String(category.priority),
    active: category.active,
  };
}

function wholeNumberError(value: string, label: string, max: number, min = 0): string | undefined {
  const text = value.trim();
  if (text === '') return `Enter the ${label}.`;
  if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > max) {
    return `Enter the ${label} as a whole number from ${String(min)} to ${String(max)}.`;
  }
  return undefined;
}

/** "5, 6, 7" are consecutive; "5, 7" are not (a category covers one grade range). */
export function gradesAreConsecutive(grades: readonly number[]): boolean {
  const sorted = [...grades].sort((a, b) => a - b);
  return sorted.every((grade, index) => index === 0 || grade === (sorted[index - 1] ?? 0) + 1);
}

export function validateCategoryForm(
  form: CategoryForm,
  mode: 'create' | 'edit',
): FieldErrors<CategoryField> {
  const errors: FieldErrors<CategoryField> = {};
  const name = form.name.trim();
  if (name === '') errors.name = 'Enter a category name.';
  else if (name.length > MAX_NAME_LENGTH) {
    errors.name = `Use at most ${String(MAX_NAME_LENGTH)} characters.`;
  }

  const code = form.code.trim().toUpperCase();
  if (mode === 'create' && code !== '' && !CODE_PATTERN.test(code)) {
    errors.code = 'Use up to 50 letters, digits, "-" or "_", starting with a letter or digit.';
  }

  const minError = wholeNumberError(form.minAge, 'minimum age', MAX_CATEGORY_AGE);
  const maxError = wholeNumberError(form.maxAge, 'maximum age', MAX_CATEGORY_AGE);
  if (minError) errors.minAge = minError;
  if (maxError) errors.maxAge = maxError;
  if (!minError && !maxError && Number(form.minAge) > Number(form.maxAge)) {
    errors.minAge = 'The minimum age cannot be higher than the maximum age.';
  }

  const grades = form.grades.map(Number);
  if (grades.length === 0) errors.grades = 'Choose at least one grade.';
  else if (!gradesAreConsecutive(grades)) {
    errors.grades = 'Choose consecutive grades (for example 5, 6 and 7).';
  }

  if (form.ageCutoffDate && !isCalendarDate(form.ageCutoffDate)) {
    errors.ageCutoffDate = 'Enter a valid date.';
  }

  const priorityError = wholeNumberError(form.priority, 'priority', MAX_CATEGORY_PRIORITY, 1);
  if (priorityError) errors.priority = priorityError;
  return errors;
}

function sortedGrades(form: CategoryForm): number[] {
  return form.grades.map(Number).sort((a, b) => a - b);
}

/** The create request. Call after validation. */
export function createInputFrom(form: CategoryForm): CreateCategoryInput {
  const code = form.code.trim().toUpperCase();
  return {
    name: form.name.trim(),
    ...(code ? { code } : {}),
    minAge: Number(form.minAge),
    maxAge: Number(form.maxAge),
    grades: sortedGrades(form),
    ageCutoffDate: form.ageCutoffDate,
    priority: Number(form.priority),
    active: form.active,
  };
}

/** Only the fields that changed, with the version the admin started from. `null` = no change. */
export function updateInputFrom(
  form: CategoryForm,
  category: StudentCategory,
): UpdateCategoryInput | null {
  const name = form.name.trim();
  const grades = sortedGrades(form);
  const changes: Omit<UpdateCategoryInput, 'expectedUpdatedAt'> = {
    ...(name !== category.name ? { name } : {}),
    ...(Number(form.minAge) !== category.minAge ? { minAge: Number(form.minAge) } : {}),
    ...(Number(form.maxAge) !== category.maxAge ? { maxAge: Number(form.maxAge) } : {}),
    ...(grades.join(',') !== category.grades.join(',') ? { grades } : {}),
    ...(form.ageCutoffDate !== category.ageCutoffDate ? { ageCutoffDate: form.ageCutoffDate } : {}),
    ...(Number(form.priority) !== category.priority ? { priority: Number(form.priority) } : {}),
  };
  if (Object.keys(changes).length === 0) return null;
  return { ...changes, expectedUpdatedAt: category.updatedAt };
}

/* ---------- Display ---------- */

export function rangeText(low: number, high: number): string {
  return low === high ? String(low) : `${String(low)}–${String(high)}`;
}

export function cutoffText(date: string | null): string {
  return date ? formatDate(date) : 'Not set';
}

/* ---------- Backend errors ---------- */

/**
 * A 409 without field details is the backend's "changed by someone else" answer to a stale
 * `expectedUpdatedAt`. Name, code and overlap conflicts always name a field.
 */
export function isStaleConflict(error: ApiError): boolean {
  return error.kind === 'conflict' && error.fieldErrors.length === 0;
}

export const STALE_MESSAGE =
  'This category was changed by someone else after you opened it. Reload it to see the latest values, then make your change again.';

export function categoryFieldErrorsFrom(error: ApiError): FieldErrors<CategoryField> {
  const result: FieldErrors<CategoryField> = {};
  for (const item of error.fieldErrors) {
    const field = CATEGORY_FIELDS.find((name) => name === item.field);
    if (!field) continue;
    result[field] =
      item.issue.trim().slice(0, MAX_ISSUE_LENGTH) ||
      'The server did not accept this value. Check it and try again.';
  }
  return result;
}

export function categorySaveErrorText(error: ApiError, action: string): string {
  if (isStaleConflict(error)) return STALE_MESSAGE;
  switch (error.kind) {
    case 'validation':
      return 'Some values were not accepted. Check the highlighted fields and try again.';
    case 'conflict':
      return 'This conflicts with another category. Check the highlighted fields.';
    case 'unauthorized':
      return 'Your session has ended. Sign in again, then try again.';
    case 'forbidden':
      return `You do not have permission to ${action}.`;
    case 'notFound':
      return 'This category no longer exists. Close this window and reload the list.';
    default:
      return `The category could not be saved. ${error.userMessage}`;
  }
}
