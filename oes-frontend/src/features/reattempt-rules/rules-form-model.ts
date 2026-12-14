import { type ApiError } from '@/services/api/api-error';
import {
  type CycleMode,
  type QuestionReusePolicy,
  type ReattemptRule,
  type ReattemptRuleInput,
  type ReuseFallback,
} from '@/types/reattempt';

/*
 * Form state and quick checks for the admin re-attempt rules. The server validates everything
 * again and is the only authority; its field errors are shown against the matching field.
 */

export const LIMITS = {
  maxAttempts: { min: 1, max: 20 },
  coolingPeriodDays: { min: 0, max: 365 },
  minimumGapDays: { min: 0, max: 365 },
  maxFee: 10_000_000,
} as const;

export interface RuleForm {
  maxAttempts: string;
  coolingPeriodDays: string;
  minimumGapDays: string;
  eligibilityCycleMode: CycleMode;
  reattemptFee: string;
  freeReattempt: boolean;
  questionReusePolicy: QuestionReusePolicy;
  reuseFallback: ReuseFallback;
  limitedReuseCount: string;
  autoEligibleAfterFail: boolean;
}

/** Fields an error can be shown against (the exam picker is outside the form). */
export type RuleField = keyof RuleForm | 'examId';
export type RuleFieldErrors = Partial<Record<RuleField, string>>;

export const RULE_FIELDS: readonly RuleField[] = [
  'examId',
  'maxAttempts',
  'coolingPeriodDays',
  'minimumGapDays',
  'eligibilityCycleMode',
  'reattemptFee',
  'freeReattempt',
  'questionReusePolicy',
  'reuseFallback',
  'limitedReuseCount',
  'autoEligibleAfterFail',
];

export function formFromRule(rule: ReattemptRule): RuleForm {
  return {
    maxAttempts: String(rule.maxAttempts),
    coolingPeriodDays: String(rule.coolingPeriodDays),
    minimumGapDays: String(rule.minimumGapDays),
    eligibilityCycleMode: rule.eligibilityCycleMode,
    reattemptFee: rule.freeReattempt ? '0' : String(rule.reattemptFee),
    freeReattempt: rule.freeReattempt,
    questionReusePolicy: rule.questionReusePolicy,
    reuseFallback: rule.reuseFallback,
    limitedReuseCount: String(rule.limitedReuseCount),
    autoEligibleAfterFail: rule.autoEligibleAfterFail,
  };
}

const INTEGER = /^\d+$/;
const MONEY = /^\d+(\.\d{1,2})?$/;

function integerError(
  value: string,
  label: string,
  range: { min: number; max: number },
): string | undefined {
  const text = value.trim();
  if (text === '') return `Enter ${label}.`;
  if (!INTEGER.test(text)) return `Enter ${label} as a whole number.`;
  const number = Number(text);
  if (number < range.min || number > range.max) {
    return `${label[0]?.toUpperCase() ?? ''}${label.slice(1)} must be between ${String(range.min)} and ${String(range.max)}.`;
  }
  return undefined;
}

/** Whether the limited-reuse count applies: only when excluding seen questions with a fallback. */
export const usesLimitedReuse = (form: RuleForm): boolean =>
  form.questionReusePolicy === 'EXCLUDE_PREVIOUSLY_SEEN' &&
  form.reuseFallback === 'ALLOW_LIMITED_REUSE';

export function validateRuleForm(form: RuleForm): RuleFieldErrors {
  const errors: RuleFieldErrors = {};
  const attempts = integerError(form.maxAttempts, 'the maximum attempts', LIMITS.maxAttempts);
  if (attempts) errors.maxAttempts = attempts;
  const cooling = integerError(
    form.coolingPeriodDays,
    'the cooling period',
    LIMITS.coolingPeriodDays,
  );
  if (cooling) errors.coolingPeriodDays = cooling;
  const gap = integerError(form.minimumGapDays, 'the minimum gap', LIMITS.minimumGapDays);
  if (gap) errors.minimumGapDays = gap;

  if (!form.freeReattempt) {
    const fee = form.reattemptFee.trim();
    if (fee === '') errors.reattemptFee = 'Enter the re-attempt fee, or turn on free re-attempts.';
    else if (!MONEY.test(fee))
      errors.reattemptFee = 'Enter the fee as a number, e.g. 500 or 499.50.';
    else if (Number(fee) > LIMITS.maxFee) errors.reattemptFee = 'The fee is too large.';
  }

  if (usesLimitedReuse(form)) {
    const text = form.limitedReuseCount.trim();
    if (!INTEGER.test(text) || Number(text) < 1) {
      errors.limitedReuseCount = 'Enter how many questions may repeat (at least 1).';
    }
  }
  return errors;
}

/**
 * The PUT body. A free re-attempt always sends fee 0, and the reuse fields are sent consistent:
 * the fallback and the limit only apply when previously seen questions are excluded.
 */
export function inputFromForm(form: RuleForm, examId: string | null): ReattemptRuleInput {
  const limited = usesLimitedReuse(form);
  const excluding = form.questionReusePolicy === 'EXCLUDE_PREVIOUSLY_SEEN';
  return {
    ...(examId ? { examId } : {}),
    maxAttempts: Number(form.maxAttempts.trim()),
    coolingPeriodDays: Number(form.coolingPeriodDays.trim()),
    minimumGapDays: Number(form.minimumGapDays.trim()),
    eligibilityCycleMode: form.eligibilityCycleMode,
    reattemptFee: form.freeReattempt ? 0 : Number(form.reattemptFee.trim()),
    freeReattempt: form.freeReattempt,
    questionReusePolicy: form.questionReusePolicy,
    reuseFallback: excluding ? form.reuseFallback : 'STRICT_EXCLUSION',
    limitedReuseCount: limited ? Number(form.limitedReuseCount.trim()) : 0,
    autoEligibleAfterFail: form.autoEligibleAfterFail,
  };
}

/** Server field errors (400 `details[]`) for the form's fields; backend wording is not shown. */
export function fieldErrorsFromApi(error: ApiError): RuleFieldErrors {
  const result: RuleFieldErrors = {};
  for (const item of error.fieldErrors) {
    const field = RULE_FIELDS.find((name) => name === item.field);
    if (field) result[field] = 'The server did not accept this value. Check it and try again.';
  }
  return result;
}

export function saveErrorText(error: ApiError): string {
  switch (error.kind) {
    case 'validation':
      return 'Some values were not accepted. Check the highlighted fields.';
    case 'forbidden':
      return 'You do not have permission to change re-attempt rules.';
    case 'notFound':
      return 'That exam could not be found among the Level 1 exams.';
    default:
      return `The rules could not be saved. ${error.userMessage}`;
  }
}
