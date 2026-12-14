import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { RAW_RULE } from '@/services/reattempt/fixtures';
import { readRule } from '@/services/reattempt/reattempt-parsers';

import {
  fieldErrorsFromApi,
  formFromRule,
  inputFromForm,
  type RuleForm,
  usesLimitedReuse,
  validateRuleForm,
} from './rules-form-model';

const base = (): RuleForm => formFromRule(readRule(RAW_RULE));

describe('formFromRule', () => {
  it('turns a rule into text fields, with fee 0 for a free rule', () => {
    expect(base()).toMatchObject({
      maxAttempts: '3',
      coolingPeriodDays: '30',
      reattemptFee: '0',
      freeReattempt: true,
      questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
    });
  });
});

describe('validateRuleForm', () => {
  it('accepts the server rule as it is', () => {
    expect(validateRuleForm(base())).toEqual({});
  });

  it('checks the whole-number ranges', () => {
    const errors = validateRuleForm({
      ...base(),
      maxAttempts: '0',
      coolingPeriodDays: '366',
      minimumGapDays: '1.5',
    });
    expect(errors.maxAttempts).toMatch(/between 1 and 20/);
    expect(errors.coolingPeriodDays).toMatch(/between 0 and 365/);
    expect(errors.minimumGapDays).toMatch(/whole number/);
    expect(validateRuleForm({ ...base(), maxAttempts: '' }).maxAttempts).toBeDefined();
  });

  it('needs a valid fee only when re-attempts are not free', () => {
    expect(validateRuleForm({ ...base(), reattemptFee: 'abc' })).toEqual({});
    const paid = { ...base(), freeReattempt: false };
    expect(validateRuleForm({ ...paid, reattemptFee: '' }).reattemptFee).toBeDefined();
    expect(validateRuleForm({ ...paid, reattemptFee: '-5' }).reattemptFee).toBeDefined();
    expect(validateRuleForm({ ...paid, reattemptFee: '499.50' })).toEqual({});
  });

  it('needs a positive limit only for limited reuse', () => {
    const limited: RuleForm = { ...base(), reuseFallback: 'ALLOW_LIMITED_REUSE' };
    expect(usesLimitedReuse(limited)).toBe(true);
    expect(
      validateRuleForm({ ...limited, limitedReuseCount: '0' }).limitedReuseCount,
    ).toBeDefined();
    expect(validateRuleForm({ ...limited, limitedReuseCount: '3' })).toEqual({});
    const reuse: RuleForm = { ...limited, questionReusePolicy: 'ALLOW_REUSE' };
    expect(usesLimitedReuse(reuse)).toBe(false);
    expect(validateRuleForm({ ...reuse, limitedReuseCount: '0' })).toEqual({});
  });
});

describe('inputFromForm', () => {
  it('sends numbers, and no examId for the Level 1 default', () => {
    const input = inputFromForm(base(), null);
    expect(input).toMatchObject({ maxAttempts: 3, coolingPeriodDays: 30, reattemptFee: 0 });
    expect('examId' in input).toBe(false);
    expect(inputFromForm(base(), 'exam-9').examId).toBe('exam-9');
  });

  it('forces fee 0 for a free re-attempt', () => {
    expect(
      inputFromForm({ ...base(), freeReattempt: true, reattemptFee: '500' }, null).reattemptFee,
    ).toBe(0);
    expect(
      inputFromForm({ ...base(), freeReattempt: false, reattemptFee: '500' }, null).reattemptFee,
    ).toBe(500);
  });

  it('keeps the reuse fields consistent', () => {
    const limited = inputFromForm(
      { ...base(), reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: '4' },
      null,
    );
    expect(limited).toMatchObject({ reuseFallback: 'ALLOW_LIMITED_REUSE', limitedReuseCount: 4 });
    const reuse = inputFromForm(
      {
        ...base(),
        questionReusePolicy: 'ALLOW_REUSE',
        reuseFallback: 'ALLOW_LIMITED_REUSE',
        limitedReuseCount: '4',
      },
      null,
    );
    expect(reuse).toMatchObject({ reuseFallback: 'STRICT_EXCLUSION', limitedReuseCount: 0 });
  });
});

describe('fieldErrorsFromApi', () => {
  it('maps server details onto known fields only', () => {
    const error = new ApiError('validation', {
      status: 400,
      fieldErrors: [
        { field: 'maxAttempts', issue: 'must be greater than 0' },
        { field: 'unknownThing', issue: 'x' },
      ],
    });
    const errors = fieldErrorsFromApi(error);
    expect(Object.keys(errors)).toEqual(['maxAttempts']);
  });
});
