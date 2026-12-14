import {
  actionRank,
  DEFAULT_PROCTORING_POLICY,
  INITIAL_INTEGRITY_SCORE,
  type ProctoringPolicy,
  proctoringPolicySchema,
  type ViolationRuleAction,
  type ViolationRules,
  violationRulesSchema,
  type ViolationThreshold,
} from '../system-settings/index.js';

import { isViolation, proctorSeverity, VIOLATION_TYPES } from './exam-runner.rules.js';

/**
 * The proctoring rule engine (docs/proctoring-rules-api.md). Pure: no database, no HTTP.
 *
 * An attempt is evaluated against the rules captured when it started: the template version's
 * violation rules, or else rules derived from the simple proctoring policy, so one engine serves
 * both. The integrity score starts at 100 and loses each event's weight (never below 0). Each
 * threshold fires at most once per attempt, at the event that reaches it.
 */

export type RulesSource = 'TEMPLATE_RULES' | 'PROCTORING_POLICY';
export type Severity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface EffectiveRules {
  readonly source: RulesSource;
  readonly rules: ViolationRules;
  /** The simple policy (for PROCTORING_POLICY: the source; its severity rules still apply). */
  readonly policy: ProctoringPolicy;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

const POLICY_ACTION: Record<ProctoringPolicy['action'], ViolationRuleAction> = {
  WARN: 'WARN',
  FLAG_FOR_REVIEW: 'FLAG_FOR_REVIEW',
  FORCE_SUBMIT: 'AUTO_SUBMIT',
};

/**
 * The simple policy as rules: every violation type weighs 100 / maxViolations and counts; at
 * `flagAfter` violations the attempt is flagged for review, at `maxViolations` the policy's action
 * applies (WARN, FLAG_FOR_REVIEW, or AUTO_SUBMIT for FORCE_SUBMIT). Off: no threshold.
 */
export function rulesFromPolicy(policy: ProctoringPolicy): ViolationRules {
  const weight = round2(INITIAL_INTEGRITY_SCORE / policy.maxViolations);
  const thresholds: ViolationThreshold[] = [
    {
      id: 'flag-after',
      metric: 'VIOLATION_COUNT',
      value: policy.flagAfter,
      action: 'FLAG_FOR_REVIEW',
    },
  ];
  const limitAction = POLICY_ACTION[policy.action];
  if (!(limitAction === 'FLAG_FOR_REVIEW' && policy.maxViolations === policy.flagAfter)) {
    thresholds.push({
      id: 'violation-limit',
      metric: 'VIOLATION_COUNT',
      value: policy.maxViolations,
      action: limitAction,
    });
  }
  return {
    enabled: policy.enabled,
    events: VIOLATION_TYPES.map((eventType) => ({ eventType, weight, countsAsViolation: true })),
    thresholds: policy.enabled ? thresholds : [],
  };
}

/** The rules an attempt is evaluated against (what it captured at start). */
export function effectiveRules(attempt: {
  proctoring_policy: Record<string, unknown> | null;
  violation_rules: Record<string, unknown> | null;
}): EffectiveRules {
  const parsedPolicy = proctoringPolicySchema.safeParse(attempt.proctoring_policy ?? {});
  const policy =
    parsedPolicy.success && attempt.proctoring_policy !== null
      ? parsedPolicy.data
      : DEFAULT_PROCTORING_POLICY;
  if (attempt.violation_rules !== null) {
    const parsed = violationRulesSchema.safeParse(attempt.violation_rules);
    if (parsed.success) return { source: 'TEMPLATE_RULES', rules: parsed.data, policy };
  }
  return { source: 'PROCTORING_POLICY', rules: rulesFromPolicy(policy), policy };
}

/** Whether an event of this type counts as a violation under the attempt's rules. */
export function countsAsViolation(effective: EffectiveRules, type: string): boolean {
  if (effective.source === 'PROCTORING_POLICY') return isViolation(type);
  return effective.rules.events.some(
    (event) => event.eventType === type && event.countsAsViolation,
  );
}

/** The event types that count as violations under the attempt's rules. */
export function violationTypesOf(effective: EffectiveRules): string[] {
  if (effective.source === 'PROCTORING_POLICY') return [...VIOLATION_TYPES];
  return effective.rules.events
    .filter((event) => event.countsAsViolation)
    .map((event) => event.eventType);
}

export function weightOf(effective: EffectiveRules, type: string): number {
  return effective.rules.events.find((event) => event.eventType === type)?.weight ?? 0;
}

/**
 * What the student's warnings say about the rules, in the simple policy's terms: the violation
 * count at which the exam is submitted (else the highest violation-count rule; 0 = none) and the
 * count from which the attempt is flagged (0 = never).
 */
export function standingOf(effective: EffectiveRules): ProctoringPolicy {
  if (effective.source === 'PROCTORING_POLICY') return effective.policy;
  const counted = effective.rules.thresholds.filter(
    (threshold) => threshold.metric === 'VIOLATION_COUNT',
  );
  const lowest = (action: ViolationRuleAction) =>
    Math.min(
      ...counted.filter((threshold) => threshold.action === action).map((t) => t.value),
      Number.POSITIVE_INFINITY,
    );
  const submitAt = lowest('AUTO_SUBMIT');
  const flagAt = lowest('FLAG_FOR_REVIEW');
  const harshest = counted.reduce<ViolationThreshold | null>(
    (worst, threshold) =>
      worst === null || actionRank(threshold.action) > actionRank(worst.action) ? threshold : worst,
    null,
  );
  return {
    enabled: effective.rules.enabled,
    maxViolations: Number.isFinite(submitAt)
      ? submitAt
      : counted.reduce((max, threshold) => Math.max(max, threshold.value), 0),
    flagAfter: Number.isFinite(flagAt) ? flagAt : 0,
    action: Number.isFinite(submitAt)
      ? 'FORCE_SUBMIT'
      : harshest && actionRank(harshest.action) >= actionRank('FLAG_FOR_REVIEW')
        ? 'FLAG_FOR_REVIEW'
        : 'WARN',
  };
}

/** Where an attempt stands before the next event. */
export interface EvaluationState {
  readonly counts: Map<string, number>;
  violations: number;
  score: number;
  readonly fired: Set<string>;
  flagged: boolean;
}

export interface Firing {
  readonly threshold: ViolationThreshold;
  /** The count or score that reached the threshold. */
  readonly observed: number;
  readonly scoreAfter: number;
}

export interface EventStep {
  readonly weight: number;
  readonly scoreAfter: number;
  readonly violation: boolean;
  readonly severity: Severity;
  readonly firings: readonly Firing[];
}

function reached(threshold: ViolationThreshold, state: EvaluationState): number | null {
  switch (threshold.metric) {
    case 'EVENT_COUNT': {
      const count = state.counts.get(threshold.eventType ?? '') ?? 0;
      return count >= threshold.value ? count : null;
    }
    case 'VIOLATION_COUNT':
      return state.violations >= threshold.value ? state.violations : null;
    case 'SCORE_AT_OR_BELOW':
      return state.score <= threshold.value ? state.score : null;
  }
}

/**
 * Applies one stored event to the state (mutated) and returns its weight, the score after it,
 * its severity and the thresholds it made fire (in configuration order). Rules switched off still
 * weigh the score; they fire nothing.
 */
export function step(effective: EffectiveRules, state: EvaluationState, type: string): EventStep {
  const priorViolations = state.violations;
  const weight = weightOf(effective, type);
  const violation = countsAsViolation(effective, type);
  state.counts.set(type, (state.counts.get(type) ?? 0) + 1);
  if (violation) state.violations += 1;
  state.score = Math.max(0, round2(state.score - weight));

  const firings: Firing[] = [];
  if (effective.rules.enabled) {
    for (const threshold of effective.rules.thresholds) {
      if (state.fired.has(threshold.id)) continue;
      const observed = reached(threshold, state);
      if (observed === null) continue;
      state.fired.add(threshold.id);
      firings.push({ threshold, observed, scoreAfter: state.score });
    }
  }

  let severity: Severity;
  if (effective.source === 'PROCTORING_POLICY') {
    severity = proctorSeverity(
      type as Parameters<typeof proctorSeverity>[0],
      priorViolations,
      effective.policy,
    );
  } else if (
    type === 'FACE_MISMATCH' ||
    firings.some(
      (firing) => actionRank(firing.threshold.action) >= actionRank('FLAG_FOR_REVIEW'),
    ) ||
    (violation && state.flagged)
  ) {
    severity = 'CRITICAL';
  } else {
    severity = weight === 0 && !violation ? 'INFO' : 'WARNING';
  }
  // A flag, a pause and an automatic submission all put the attempt in the review queue.
  if (
    firings.some((firing) => actionRank(firing.threshold.action) >= actionRank('FLAG_FOR_REVIEW'))
  ) {
    state.flagged = true;
  }
  return { weight, scoreAfter: state.score, violation, severity, firings };
}

/** What the student is told when a threshold acts (never the score or the rule's numbers). */
export const DEFAULT_ACTION_MESSAGES: Record<ViolationRuleAction, string> = {
  WARN: 'This activity was recorded. Please follow the exam rules.',
  FINAL_WARNING:
    'Final warning: further violations may lead to your exam being paused or submitted.',
  FLAG_FOR_REVIEW: 'Your attempt has been flagged for review.',
  PAUSE: 'Your exam has been paused. A proctor will review it before you can continue.',
  AUTO_SUBMIT: 'Your exam was submitted automatically because of proctoring violations.',
};
