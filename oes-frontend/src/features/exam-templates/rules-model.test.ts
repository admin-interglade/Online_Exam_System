import { describe, expect, it } from 'vitest';

import {
  presetRules,
  ruleFormField,
  type RulesValues,
  rulesValues,
  ruleThreshold,
  thresholdSummary,
  toViolationRules,
  validateRules,
} from './rules-model';

const custom = (patch: Partial<RulesValues> = {}): RulesValues => ({
  proctorMode: 'CUSTOM',
  rulesEnabled: true,
  ...presetRules(),
  ...patch,
});

describe('violation rules form', () => {
  it('offers the 3 → final warning, 5 → automatic submission preset, valid as it is', () => {
    const values = custom();
    expect(values.ruleThresholds.map(thresholdSummary)).toEqual([
      '3 × Tab switch → Final warning',
      '5 × Tab switch → Submit automatically',
      'Integrity score 50 or below → Flag for review',
    ]);
    expect(validateRules(values)).toEqual({});
    const rules = toViolationRules(values);
    expect(rules.thresholds[0]).toEqual({
      id: 'rule-1',
      metric: 'EVENT_COUNT',
      eventType: 'TAB_SWITCH',
      value: 3,
      action: 'FINAL_WARNING',
    });
    expect(rules.thresholds[2]).not.toHaveProperty('eventType');
  });

  it('refuses a later threshold that is milder than an earlier one', () => {
    const values = custom();
    const [first, second] = values.ruleThresholds;
    if (!first || !second) throw new Error('preset');
    const errors = validateRules({
      ...values,
      ruleThresholds: [first, { ...second, action: 'WARN' }],
    });
    expect(errors.ruleThresholds).toBe(
      'A later threshold cannot be milder than an earlier one (3: Final warning, 5: Warning).',
    );
  });

  it('checks each value with a clear message', () => {
    const values = custom();
    const errors = validateRules({
      ...values,
      ruleEvents: values.ruleEvents.map((event, index) =>
        index === 0 ? { ...event, weight: '120' } : event,
      ),
      ruleThresholds: [
        ruleThreshold([], { eventType: '', value: '3' }),
        ruleThreshold([], { metric: 'VIOLATION_COUNT', value: '0' }),
        ruleThreshold([], { metric: 'SCORE_AT_OR_BELOW', value: '100' }),
        ruleThreshold([], { eventType: 'PAGE_RELOAD', value: '2' }),
      ],
    });
    expect(errors['ruleEvents.0.weight']).toBe(
      'Enter a weight from 0 to 100 with at most two decimals.',
    );
    expect(errors['ruleThresholds.0.eventType']).toBe('Choose the event to count.');
    expect(errors['ruleThresholds.1.value']).toBe('Enter a whole number from 1 to 200.');
    expect(errors['ruleThresholds.2.value']).toBe(
      'Enter a score from 0 to 99.99 with at most two decimals.',
    );
    expect(errors['ruleThresholds.3.eventType']).toBe(
      'Add Page reloaded to the weighted events first.',
    );
  });

  it('refuses a score rule when nothing has a weight, and repeated values', () => {
    const values = custom({
      ruleEvents: custom().ruleEvents.map((event) => ({ ...event, weight: '0' })),
    });
    const scoreRule = ruleThreshold([], { metric: 'SCORE_AT_OR_BELOW', value: '40' });
    expect(
      validateRules({ ...values, ruleThresholds: [scoreRule] })['ruleThresholds.0.value'],
    ).toBe('No event has a weight, so the score never drops.');
    const twice = custom();
    const first = twice.ruleThresholds[0];
    if (!first) throw new Error('preset');
    expect(
      validateRules({ ...twice, ruleThresholds: [first, { ...first, key: 'other', id: 'x' }] })[
        'ruleThresholds.1.value'
      ],
    ).toBe('Another threshold already uses this value.');
  });

  it('round-trips the rules a template has, keeping threshold ids', () => {
    const rules = toViolationRules(custom());
    const back = rulesValues(rules);
    expect(back.proctorMode).toBe('CUSTOM');
    expect(toViolationRules(back)).toEqual(rules);
    expect(rulesValues(null).proctorMode).toBe('SIMPLE');
  });

  it('maps the server field paths to the form', () => {
    expect(ruleFormField('violationRules.thresholds.1.value')).toBe('ruleThresholds.1.value');
    expect(ruleFormField('violationRules.thresholds.0.eventType')).toBe(
      'ruleThresholds.0.eventType',
    );
    expect(ruleFormField('violationRules.events.2.weight')).toBe('ruleEvents.2.weight');
    expect(ruleFormField('violationRules.thresholds')).toBe('ruleThresholds');
    expect(ruleFormField('proctoringPolicy.maxViolations')).toBeNull();
  });
});
