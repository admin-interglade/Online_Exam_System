import { type ApiError } from '@/services/api/api-error';
import {
  type ExamAgeInput,
  type ExamEligibilityConfig,
  type ExamPublicationStatus,
  type PracticeLimitInput,
} from '@/types/student-categories';
import { type Option, type Tone } from '@/types/ui';

import { type FieldSupport } from './access';

/*
 * Form state, quick client checks and display wording. The backend re-validates everything,
 * including overlap between categories, and is the only authority.
 */

export const PUBLICATION_STATUS_TEXT: Readonly<
  Record<ExamPublicationStatus, { label: string; tone: Tone }>
> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  PUBLISHED: { label: 'Published', tone: 'success' },
  CLOSED: { label: 'Closed', tone: 'warning' },
  ARCHIVED: { label: 'Archived', tone: 'neutral' },
};

const MAX_ISSUE_LENGTH = 200;

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

/* ---------- Formatting ---------- */

/** "1 year", "9 years"; the same wording everywhere an age is shown. */
export function formatAge(age: number | null): string {
  if (age === null) return 'Not set';
  return `${String(age)} ${age === 1 ? 'year' : 'years'}`;
}

/** "2026-11-01" shown as that calendar day, whatever the admin's time zone. */
export function formatDate(isoDate: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  );
}

/* ---------- Eligibility form ---------- */

export interface EligibilityForm {
  name: string;
  minAge: string;
  maxAge: string;
  gradeIds: string[];
  /** ISO "YYYY-MM-DD" or null. */
  ageCutoffDate: string | null;
  /** A category's active status. Never the exam's publication status. */
  active: boolean;
}

export type EligibilityField = keyof EligibilityForm;

export const ELIGIBILITY_FIELDS: readonly EligibilityField[] = [
  'name',
  'minAge',
  'maxAge',
  'gradeIds',
  'ageCutoffDate',
  'active',
];

export function eligibilityFormFrom(exam: ExamEligibilityConfig | null): EligibilityForm {
  return {
    name: '',
    minAge: exam?.minAge === null || !exam ? '' : String(exam.minAge),
    maxAge: exam?.maxAge === null || !exam ? '' : String(exam.maxAge),
    gradeIds: [],
    ageCutoffDate: null,
    active: true,
  };
}

function ageError(value: string, label: string): string | undefined {
  const text = value.trim();
  if (text === '') return `Enter the ${label}.`;
  if (!/^\d+$/.test(text)) return `Enter the ${label} as a whole number of years, 0 or more.`;
  if (!Number.isSafeInteger(Number(text))) return `The ${label} is too large.`;
  return undefined;
}

/** True for a real calendar day written as "YYYY-MM-DD" (so not 2026-02-30). */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Quick checks for the fields the contract supports. Fields that are switched off are not
 * checked (they are not shown and not sent). No rule is applied to whether the cut-off date is
 * in the past or the future: that business rule has not been agreed.
 */
export function validateEligibilityForm(
  form: EligibilityForm,
  support: FieldSupport,
  gradeOptions: readonly Option[],
): FieldErrors<EligibilityField> {
  const errors: FieldErrors<EligibilityField> = {};
  if (support.name && form.name.trim() === '') errors.name = 'Enter a category name.';

  const minError = ageError(form.minAge, 'minimum age');
  const maxError = ageError(form.maxAge, 'maximum age');
  if (minError) errors.minAge = minError;
  if (maxError) errors.maxAge = maxError;
  if (!minError && !maxError && Number(form.minAge.trim()) > Number(form.maxAge.trim())) {
    errors.minAge = 'The minimum age cannot be higher than the maximum age.';
  }

  if (support.grades) {
    const known = new Set(gradeOptions.map((option) => option.value));
    if (form.gradeIds.length === 0) errors.gradeIds = 'Choose at least one grade.';
    else if (new Set(form.gradeIds).size !== form.gradeIds.length) {
      errors.gradeIds = 'A grade is selected more than once.';
    } else if (form.gradeIds.some((id) => !known.has(id))) {
      errors.gradeIds = 'Choose grades from the list.';
    }
  }

  if (support.ageCutoffDate && form.ageCutoffDate && !isCalendarDate(form.ageCutoffDate)) {
    errors.ageCutoffDate = 'Enter a valid date.';
  }
  return errors;
}

/** Only the request fields the confirmed R21 / R22 schema defines. Call after validation. */
export function examAgeInputFrom(form: EligibilityForm): ExamAgeInput {
  return { minAge: Number(form.minAge.trim()), maxAge: Number(form.maxAge.trim()) };
}

/* ---------- Daily practice limit (category override) ---------- */

export const MAX_PRACTICE_LIMIT = 1000;

export interface PracticeLimitForm {
  /** Whether the category overrides the organization's default daily practice limit. */
  enabled: boolean;
  limit: string;
}

export type PracticeLimitField = 'practiceDailyLimit' | 'practiceLimitEnabled';

export function practiceLimitFormFrom(exam: ExamEligibilityConfig): PracticeLimitForm {
  return {
    enabled: exam.practiceLimitEnabled,
    limit: exam.practiceDailyLimit === null ? '' : String(exam.practiceDailyLimit),
  };
}

/** The limit only matters while the override is on; 0 is allowed (no practice tests). */
export function validatePracticeLimit(form: PracticeLimitForm): FieldErrors<PracticeLimitField> {
  if (!form.enabled) return {};
  const value = form.limit.trim();
  if (value === '') return { practiceDailyLimit: 'Enter the number of practice tests per day.' };
  if (!/^\d+$/.test(value) || Number(value) > MAX_PRACTICE_LIMIT) {
    return {
      practiceDailyLimit: `Enter a whole number from 0 to ${String(MAX_PRACTICE_LIMIT)}.`,
    };
  }
  return {};
}

/**
 * Only what the admin changed. Turning the override on sends the limit with it, so the backend
 * never has an enabled override without a number. Call after validation.
 */
export function practiceLimitInputFrom(
  form: PracticeLimitForm,
  exam: ExamEligibilityConfig,
): PracticeLimitInput {
  const enabledChanged = form.enabled !== exam.practiceLimitEnabled;
  const limit = Number(form.limit.trim());
  const limitChanged = form.enabled && limit !== exam.practiceDailyLimit;
  return {
    ...(form.enabled && (enabledChanged || limitChanged) ? { practiceDailyLimit: limit } : {}),
    ...(enabledChanged ? { practiceLimitEnabled: form.enabled } : {}),
  };
}

/** True when the exam has no own age limits and the admin left both age boxes empty. */
export function agesLeftBlank(form: EligibilityForm, exam: ExamEligibilityConfig): boolean {
  return (
    exam.minAge === null &&
    exam.maxAge === null &&
    form.minAge.trim() === '' &&
    form.maxAge.trim() === ''
  );
}

export function practiceLimitText(exam: ExamEligibilityConfig): string {
  if (exam.practiceLimitEnabled && exam.practiceDailyLimit !== null) {
    return exam.practiceDailyLimit === 0
      ? 'No practice tests allowed'
      : `${String(exam.practiceDailyLimit)} per student per day`;
  }
  return 'Organization default';
}

/** Backend field errors on the practice-limit fields. */
export function practiceFieldErrorsFrom(error: ApiError): FieldErrors<PracticeLimitField> {
  const result: FieldErrors<PracticeLimitField> = {};
  for (const item of error.fieldErrors) {
    if (item.field !== 'practiceDailyLimit' && item.field !== 'practiceLimitEnabled') continue;
    result[item.field] =
      item.issue.trim().slice(0, MAX_ISSUE_LENGTH) ||
      'The server did not accept this value. Check it and try again.';
  }
  return result;
}

/* ---------- Backend errors ---------- */

/**
 * Field errors reported by the backend, with the backend's own explanation when it gave one
 * (for example why a range overlaps another category).
 */
export function fieldErrorsFrom(error: ApiError): FieldErrors<EligibilityField> {
  const result: FieldErrors<EligibilityField> = {};
  for (const item of error.fieldErrors) {
    const field = ELIGIBILITY_FIELDS.find((name) => name === item.field);
    if (!field) continue;
    const issue = item.issue.trim().slice(0, MAX_ISSUE_LENGTH);
    result[field] = issue || 'The server did not accept this value. Check it and try again.';
  }
  return result;
}

export function saveErrorText(error: ApiError): string {
  switch (error.kind) {
    case 'validation':
      return 'Some values were not accepted. Check the highlighted fields and try again.';
    case 'conflict':
      return 'The server rejected this configuration because it conflicts with existing data, for example an overlapping category or a change made by someone else. Your values are kept: adjust them, or close and reopen the exam to see the latest configuration.';
    case 'unauthorized':
      return 'Your session has ended. Sign in again, then save your changes.';
    case 'forbidden':
      return 'You do not have permission to change this exam configuration.';
    case 'notFound':
      return 'This exam no longer exists. Close this window and check the exam ID.';
    default:
      return `The changes could not be saved. ${error.userMessage}`;
  }
}

export function loadErrorText(error: ApiError): { title: string; message: string } {
  switch (error.kind) {
    case 'notFound':
      return {
        title: 'Exam not found',
        message: 'No exam has this ID. Check the ID and try again.',
      };
    case 'forbidden':
      return {
        title: 'Permission denied',
        message: 'You do not have permission to view this exam configuration.',
      };
    case 'unauthorized':
      return { title: 'Signed out', message: 'Your session has ended. Sign in again to continue.' };
    default:
      return { title: 'The exam configuration could not be loaded', message: error.userMessage };
  }
}
