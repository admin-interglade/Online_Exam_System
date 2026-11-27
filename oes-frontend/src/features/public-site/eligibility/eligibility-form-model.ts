import { type ValidationSchema } from '@/hooks/use-form';
import { type EligibilityCheckRequest, type PublicReference } from '@/types/public-site';
import { type Option } from '@/types/ui';
import { parseDisplayDate, todayIso } from '@/utils/date';
import { required, type Validator } from '@/utils/validators';

export type EligibilityFormValues = {
  dateOfBirth: string | null;
  gradeId: string | null;
  examId: string | null;
};

export const EMPTY_ELIGIBILITY_FORM: EligibilityFormValues = {
  dateOfBirth: null,
  gradeId: null,
  examId: null,
};

export const ELIGIBILITY_MESSAGES = {
  dateRequired: 'Enter your date of birth.',
  dateInvalid: 'Enter a real date of birth in the format shown.',
  dateInFuture: "Date of birth can't be in the future.",
  gradeRequired: 'Select your current grade.',
  examRequired: 'Select the exam you want to check.',
} as const;

/** Problem with the text typed in the date field, which the picker does not commit as a value. */
export type DateTextIssue = 'invalid' | 'future' | null;

/** Input checks only. Whether someone is eligible is decided by the backend, never here. */
export const notInFuture: Validator<string | null> = (value) =>
  value && value > todayIso() ? ELIGIBILITY_MESSAGES.dateInFuture : undefined;

export function getDateTextIssue(text: string, locale?: string): DateTextIssue {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const iso = parseDisplayDate(trimmed, locale);
  if (!iso) return 'invalid';
  return iso > todayIso() ? 'future' : null;
}

export function dateTextIssueMessage(issue: DateTextIssue): string | undefined {
  if (issue === 'invalid') return ELIGIBILITY_MESSAGES.dateInvalid;
  if (issue === 'future') return ELIGIBILITY_MESSAGES.dateInFuture;
  return undefined;
}

export function buildValidation(examSpecific: boolean): ValidationSchema<EligibilityFormValues> {
  return {
    dateOfBirth: [required(ELIGIBILITY_MESSAGES.dateRequired), notInFuture],
    gradeId: [required(ELIGIBILITY_MESSAGES.gradeRequired)],
    examId: examSpecific ? [required(ELIGIBILITY_MESSAGES.examRequired)] : [],
  };
}

/** Backend references as select options, in the order the backend publishes them. */
export function toOptions(references: PublicReference[]): Option[] {
  return references.map(({ id, name }) => ({ value: id, label: name }));
}

/** Converts validated form values into the API request. */
export function toCheckRequest(
  values: EligibilityFormValues,
  examSpecific: boolean,
): EligibilityCheckRequest | null {
  if (!values.dateOfBirth || !values.gradeId) return null;
  return {
    dateOfBirth: values.dateOfBirth,
    gradeId: values.gradeId,
    examId: examSpecific ? values.examId : null,
  };
}
