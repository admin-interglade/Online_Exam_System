import { describe, expect, it } from 'vitest';

import {
  DETECTION_EVENT_TYPES,
  PROCTOR_EVENT_TYPES,
} from '../../src/modules/exam-runner/exam-runner.rules.js';
import {
  effectiveRules,
  type EvaluationState,
  rulesFromPolicy,
  standingOf,
  step,
  violationTypesOf,
} from '../../src/modules/exam-runner/rule-engine.js';
import {
  RULE_EVENT_TYPES,
  type ViolationRules,
  violationRulesSchema,
} from '../../src/modules/system-settings/index.js';

const TAB_RULES: ViolationRules = {
  enabled: true,
  events: [
    { eventType: 'TAB_SWITCH', weight: 10, countsAsViolation: true },
    { eventType: 'WINDOW_BLUR', weight: 0, countsAsViolation: false },
    { eventType: 'FACE_MISMATCH', weight: 25, countsAsViolation: true },
  ],
  thresholds: [
    {
      id: 'tab-final',
      metric: 'EVENT_COUNT',
      eventType: 'TAB_SWITCH',
      value: 3,
      action: 'FINAL_WARNING',
    },
    {
      id: 'tab-submit',
      metric: 'EVENT_COUNT',
      eventType: 'TAB_SWITCH',
      value: 5,
      action: 'AUTO_SUBMIT',
    },
    { id: 'score-flag', metric: 'SCORE_AT_OR_BELOW', value: 60, action: 'FLAG_FOR_REVIEW' },
  ],
};

const fresh = (overrides: Partial<EvaluationState> = {}): EvaluationState => ({
  counts: new Map(),
  violations: 0,
  score: 100,
  fired: new Set(),
  flagged: false,
  ...overrides,
});

const templateAttempt = (rules: ViolationRules) => ({
  proctoring_policy: null,
  violation_rules: rules as unknown as Record<string, unknown>,
});

/** Runs events through the engine and lists which thresholds fired at which event (1-based). */
function run(rules: ViolationRules, types: readonly string[], state = fresh()) {
  const effective = effectiveRules(templateAttempt(rules));
  return types.map((type) => step(effective, state, type));
}

describe('violation rules schema', () => {
  it('accepts the 3 → final warning, 5 → auto-submit preset', () => {
    expect(violationRulesSchema.safeParse(TAB_RULES).success).toBe(true);
  });

  const invalid = (patch: Partial<ViolationRules>) =>
    violationRulesSchema.safeParse({ ...TAB_RULES, ...patch });

  it('rejects a later threshold that is milder than an earlier one in the same lane', () => {
    const result = invalid({
      thresholds: [
        {
          id: 'a',
          metric: 'EVENT_COUNT',
          eventType: 'TAB_SWITCH',
          value: 3,
          action: 'FINAL_WARNING',
        },
        { id: 'b', metric: 'EVENT_COUNT', eventType: 'TAB_SWITCH', value: 5, action: 'WARN' },
      ],
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('cannot be milder');
  });

  it('rejects duplicate event types, duplicate ids and duplicate thresholds', () => {
    expect(
      invalid({
        events: [
          { eventType: 'TAB_SWITCH', weight: 1, countsAsViolation: true },
          { eventType: 'TAB_SWITCH', weight: 2, countsAsViolation: true },
        ],
      }).success,
    ).toBe(false);
    expect(
      invalid({
        thresholds: [
          { id: 'x', metric: 'VIOLATION_COUNT', value: 2, action: 'WARN' },
          { id: 'x', metric: 'VIOLATION_COUNT', value: 3, action: 'WARN' },
        ],
      }).success,
    ).toBe(false);
    expect(
      invalid({
        thresholds: [
          { id: 'x', metric: 'VIOLATION_COUNT', value: 2, action: 'WARN' },
          { id: 'y', metric: 'VIOLATION_COUNT', value: 2, action: 'PAUSE' },
        ],
      }).success,
    ).toBe(false);
  });

  it('rejects an event count rule without a configured event type, and out-of-range values', () => {
    expect(
      invalid({ thresholds: [{ id: 'x', metric: 'EVENT_COUNT', value: 2, action: 'WARN' }] })
        .success,
    ).toBe(false);
    expect(
      invalid({
        thresholds: [
          { id: 'x', metric: 'EVENT_COUNT', eventType: 'COPY_PASTE', value: 2, action: 'WARN' },
        ],
      }).success,
    ).toBe(false);
    expect(
      invalid({ thresholds: [{ id: 'x', metric: 'VIOLATION_COUNT', value: 0, action: 'WARN' }] })
        .success,
    ).toBe(false);
    expect(
      invalid({
        thresholds: [{ id: 'x', metric: 'SCORE_AT_OR_BELOW', value: 100, action: 'WARN' }],
      }).success,
    ).toBe(false);
    expect(
      invalid({ events: [{ eventType: 'TAB_SWITCH', weight: 101, countsAsViolation: true }] })
        .success,
    ).toBe(false);
  });

  it('lists exactly the event types the runner records', () => {
    expect([...RULE_EVENT_TYPES].sort()).toEqual(
      [...PROCTOR_EVENT_TYPES, ...DETECTION_EVENT_TYPES].sort(),
    );
  });
});

describe('rule engine thresholds', () => {
  it('fires nothing below the threshold and fires exactly at the boundary', () => {
    const steps = run(TAB_RULES, ['TAB_SWITCH', 'TAB_SWITCH', 'TAB_SWITCH']);
    expect(steps[0]?.firings).toEqual([]);
    expect(steps[1]?.firings).toEqual([]);
    expect(steps[2]?.firings.map((f) => f.threshold.id)).toEqual(['tab-final']);
    expect(steps[2]?.firings[0]?.observed).toBe(3);
  });

  it('auto-submits at the fifth tab switch and flags when the score reaches 60', () => {
    const steps = run(
      TAB_RULES,
      Array.from({ length: 5 }, () => 'TAB_SWITCH'),
    );
    expect(steps.map((s) => s.scoreAfter)).toEqual([90, 80, 70, 60, 50]);
    expect(steps[3]?.firings.map((f) => f.threshold.id)).toEqual(['score-flag']);
    expect(steps[4]?.firings.map((f) => f.threshold.action)).toEqual(['AUTO_SUBMIT']);
  });

  it('fires each threshold once, however many events follow (replays never act twice)', () => {
    const steps = run(
      TAB_RULES,
      Array.from({ length: 9 }, () => 'TAB_SWITCH'),
    );
    const fired = steps.flatMap((s) => s.firings.map((f) => f.threshold.id));
    expect(fired).toEqual(['tab-final', 'score-flag', 'tab-submit']);
  });

  it('starts from the stored state: thresholds already evaluated do not fire again', () => {
    const state = fresh({
      counts: new Map([['TAB_SWITCH', 3]]),
      violations: 3,
      score: 70,
      fired: new Set(['tab-final']),
    });
    const steps = run(TAB_RULES, ['TAB_SWITCH'], state);
    expect(steps[0]?.firings.map((f) => f.threshold.id)).toEqual(['score-flag']);
    expect(state.counts.get('TAB_SWITCH')).toBe(4);
  });

  it('never takes the score below 0, and weightless events leave it unchanged', () => {
    const steps = run(TAB_RULES, [
      'WINDOW_BLUR',
      'FACE_MISMATCH',
      'FACE_MISMATCH',
      'FACE_MISMATCH',
      'FACE_MISMATCH',
      'FACE_MISMATCH',
    ]);
    expect(steps[0]?.scoreAfter).toBe(100);
    expect(steps[0]?.severity).toBe('INFO');
    expect(steps.at(-1)?.scoreAfter).toBe(0);
  });

  it('counts only the configured violation types', () => {
    const state = fresh();
    run(TAB_RULES, ['WINDOW_BLUR', 'TAB_SWITCH', 'COPY_PASTE'], state);
    expect(state.violations).toBe(1);
    expect(violationTypesOf(effectiveRules(templateAttempt(TAB_RULES)))).toEqual([
      'TAB_SWITCH',
      'FACE_MISMATCH',
    ]);
  });

  it('switched-off rules still score events but fire nothing', () => {
    const steps = run(
      { ...TAB_RULES, enabled: false },
      Array.from({ length: 6 }, () => 'TAB_SWITCH'),
    );
    expect(steps.flatMap((s) => s.firings)).toEqual([]);
    expect(steps.at(-1)?.scoreAfter).toBe(40);
  });

  it('marks an event CRITICAL when it fires a flag or harsher', () => {
    const steps = run(
      TAB_RULES,
      Array.from({ length: 5 }, () => 'TAB_SWITCH'),
    );
    expect(steps.map((s) => s.severity)).toEqual([
      'WARNING',
      'WARNING',
      'WARNING',
      'CRITICAL',
      'CRITICAL',
    ]);
  });
});

describe('simple policy as rules', () => {
  it('converts a FORCE_SUBMIT policy into a flag and an auto-submit threshold', () => {
    const rules = rulesFromPolicy({
      enabled: true,
      maxViolations: 4,
      flagAfter: 2,
      action: 'FORCE_SUBMIT',
    });
    expect(rules.thresholds.map((t) => [t.id, t.value, t.action])).toEqual([
      ['flag-after', 2, 'FLAG_FOR_REVIEW'],
      ['violation-limit', 4, 'AUTO_SUBMIT'],
    ]);
    expect(rules.events.every((event) => event.weight === 25 && event.countsAsViolation)).toBe(
      true,
    );
  });

  it('keeps the old behaviour: submits at the maximum and not before', () => {
    const effective = effectiveRules({
      proctoring_policy: { enabled: true, maxViolations: 3, flagAfter: 2, action: 'FORCE_SUBMIT' },
      violation_rules: null,
    });
    expect(effective.source).toBe('PROCTORING_POLICY');
    const state = fresh();
    const actions = ['TAB_SWITCH', 'TAB_SWITCH', 'TAB_SWITCH'].map((type) =>
      step(effective, state, type).firings.map((f) => f.threshold.action),
    );
    expect(actions).toEqual([[], ['FLAG_FOR_REVIEW'], ['AUTO_SUBMIT']]);
  });

  it('a disabled policy has no thresholds', () => {
    expect(
      rulesFromPolicy({ enabled: false, maxViolations: 5, flagAfter: 3, action: 'WARN' })
        .thresholds,
    ).toEqual([]);
  });

  it('describes template rules to the student in the simple policy terms', () => {
    const standing = standingOf(
      effectiveRules(
        templateAttempt({
          ...TAB_RULES,
          thresholds: [
            { id: 'flag', metric: 'VIOLATION_COUNT', value: 2, action: 'FLAG_FOR_REVIEW' },
            { id: 'submit', metric: 'VIOLATION_COUNT', value: 4, action: 'AUTO_SUBMIT' },
          ],
        }),
      ),
    );
    expect(standing).toEqual({
      enabled: true,
      maxViolations: 4,
      flagAfter: 2,
      action: 'FORCE_SUBMIT',
    });
    // No violation-count rule: no limit to show.
    expect(standingOf(effectiveRules(templateAttempt(TAB_RULES))).maxViolations).toBe(0);
  });

  it('falls back to the simple policy when stored rules are unreadable', () => {
    const effective = effectiveRules({
      proctoring_policy: null,
      violation_rules: { enabled: 'yes' },
    });
    expect(effective.source).toBe('PROCTORING_POLICY');
  });
});
