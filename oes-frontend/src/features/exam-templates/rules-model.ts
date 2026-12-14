import {
  MAX_RULE_COUNT,
  MAX_RULE_MESSAGE,
  MAX_RULE_THRESHOLDS,
  RULE_EVENT_TYPES,
  type RuleEventType,
  VIOLATION_RULE_ACTIONS,
  type ViolationRuleAction,
  type ViolationRuleMetric,
  type ViolationRules,
  type ViolationThreshold,
} from '@/types/exam-templates';

/*
 * Form state of the configurable violation rules (docs/proctoring-rules-api.md). Like the rest of
 * the template form, numbers are kept as typed and only converted by `toViolationRules` once
 * `validateRules` accepted them. The checks mirror the backend's; the backend still decides.
 */

/** SIMPLE: the violation limit and flag of the proctoring policy. CUSTOM: weights and thresholds. */
export type ProctorMode = 'SIMPLE' | 'CUSTOM';

export interface RuleEventValues {
  readonly key: string;
  readonly eventType: RuleEventType;
  readonly weight: string;
  readonly countsAsViolation: boolean;
}

export interface RuleThresholdValues {
  readonly key: string;
  /** Kept from the server, so a saved threshold keeps its identity; new ones get `rule-N`. */
  readonly id: string;
  readonly metric: ViolationRuleMetric;
  /** EVENT_COUNT only; '' until chosen. */
  readonly eventType: RuleEventType | '';
  readonly value: string;
  readonly action: ViolationRuleAction;
  /** Blank: the default wording for the action. */
  readonly message: string;
}

export interface RulesValues {
  readonly proctorMode: ProctorMode;
  readonly rulesEnabled: boolean;
  readonly ruleEvents: readonly RuleEventValues[];
  readonly ruleThresholds: readonly RuleThresholdValues[];
}

export const RULE_EVENT_LABEL: Readonly<Record<RuleEventType, string>> = {
  TAB_SWITCH: 'Tab switch',
  WINDOW_BLUR: 'Window lost focus',
  FULLSCREEN_EXIT: 'Left fullscreen',
  COPY_PASTE: 'Copy or paste',
  RIGHT_CLICK: 'Right click',
  KEYBOARD_SHORTCUT: 'Blocked keyboard shortcut',
  WINDOW_RESIZE: 'Window resized',
  PAGE_RELOAD: 'Page reloaded',
  MULTIPLE_DISPLAYS: 'Second display',
  CAMERA_DENIED: 'Camera access denied',
  CAMERA_LOST: 'Camera lost',
  NETWORK_LOST: 'Network lost',
  NETWORK_DISCONNECTED: 'Disconnected',
  NETWORK_RECONNECTED: 'Reconnected',
  AUDIO_ACTIVITY: 'Audio activity',
  NO_FACE: 'No face detected',
  MULTIPLE_FACES: 'Multiple faces',
  FACE_TURNED_AWAY: 'Face turned away',
  FACE_MISMATCH: 'Possible face mismatch',
  OTHER: 'Other',
};

export const RULE_ACTION_LABEL: Readonly<Record<ViolationRuleAction, string>> = {
  WARN: 'Warning',
  FINAL_WARNING: 'Final warning',
  FLAG_FOR_REVIEW: 'Flag for review',
  PAUSE: 'Pause the exam',
  AUTO_SUBMIT: 'Submit automatically',
};

export const RULE_METRIC_LABEL: Readonly<Record<ViolationRuleMetric, string>> = {
  EVENT_COUNT: 'Count of one event type',
  VIOLATION_COUNT: 'Count of all violations',
  SCORE_AT_OR_BELOW: 'Integrity score at or below',
};

let keySequence = 0;
const nextKey = (prefix: string) => {
  keySequence += 1;
  return `${prefix}-${String(keySequence)}`;
};

const blank = (text: string) => text.trim() === '';
const decimal = (text: string) =>
  /^\d{1,3}(\.\d{1,2})?$/.test(text.trim()) ? Number(text.trim()) : Number.NaN;
const whole = (text: string) => (/^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);
const rank = (action: ViolationRuleAction) => VIOLATION_RULE_ACTIONS.indexOf(action);

export function ruleEvent(
  eventType: RuleEventType,
  weight = '0',
  countsAsViolation = true,
): RuleEventValues {
  return { key: nextKey('rule-event'), eventType, weight, countsAsViolation };
}

/** A new threshold with an id the others do not use. */
export function ruleThreshold(
  existing: readonly RuleThresholdValues[],
  patch: Partial<Omit<RuleThresholdValues, 'key' | 'id'>> = {},
): RuleThresholdValues {
  const used = new Set(existing.map((threshold) => threshold.id));
  let n = existing.length + 1;
  while (used.has(`rule-${String(n)}`)) n += 1;
  return {
    key: nextKey('rule-threshold'),
    id: `rule-${String(n)}`,
    metric: 'EVENT_COUNT',
    eventType: '',
    value: '',
    action: 'WARN',
    message: '',
    ...patch,
  };
}

/**
 * The starting rules offered by "Use the recommended rules": tab switches weigh 10 points, with a
 * final warning at the 3rd and an automatic submission at the 5th; other browser and webcam events
 * weigh less, and an integrity score of 50 or below flags the attempt for review.
 */
export function presetRules(): Pick<RulesValues, 'ruleEvents' | 'ruleThresholds'> {
  const ruleEvents = [
    ruleEvent('TAB_SWITCH', '10'),
    ruleEvent('FULLSCREEN_EXIT', '5'),
    ruleEvent('COPY_PASTE', '5'),
    ruleEvent('MULTIPLE_DISPLAYS', '10'),
    ruleEvent('NO_FACE', '5'),
    ruleEvent('MULTIPLE_FACES', '10'),
    ruleEvent('FACE_MISMATCH', '15'),
    ruleEvent('WINDOW_BLUR', '0', false),
  ];
  const first = ruleThreshold([], {
    eventType: 'TAB_SWITCH',
    value: '3',
    action: 'FINAL_WARNING',
  });
  const second = ruleThreshold([first], {
    eventType: 'TAB_SWITCH',
    value: '5',
    action: 'AUTO_SUBMIT',
  });
  const third = ruleThreshold([first, second], {
    metric: 'SCORE_AT_OR_BELOW',
    value: '50',
    action: 'FLAG_FOR_REVIEW',
  });
  return { ruleEvents, ruleThresholds: [first, second, third] };
}

/** The form fields of a template's rules (none: the simple policy is used). */
export function rulesValues(rules: ViolationRules | null): RulesValues {
  if (rules === null) {
    return { proctorMode: 'SIMPLE', rulesEnabled: true, ...presetRules() };
  }
  return {
    proctorMode: 'CUSTOM',
    rulesEnabled: rules.enabled,
    ruleEvents: rules.events.map((event) =>
      ruleEvent(event.eventType, String(event.weight), event.countsAsViolation),
    ),
    ruleThresholds: rules.thresholds.map((threshold) => ({
      key: nextKey('rule-threshold'),
      id: threshold.id,
      metric: threshold.metric,
      eventType: threshold.eventType ?? '',
      value: String(threshold.value),
      action: threshold.action,
      message: threshold.message ?? '',
    })),
  };
}

const isCount = (metric: ViolationRuleMetric) => metric !== 'SCORE_AT_OR_BELOW';

/** The threshold's value as a number, or NaN when it is not valid for its metric. */
function thresholdValue(threshold: RuleThresholdValues): number {
  if (isCount(threshold.metric)) {
    const value = whole(threshold.value);
    return value >= 1 && value <= MAX_RULE_COUNT ? value : Number.NaN;
  }
  const value = decimal(threshold.value);
  return value >= 0 && value < 100 ? value : Number.NaN;
}

/** Problems with the rules, keyed `ruleEvents.N.weight`, `ruleThresholds.N.value`, … */
export function validateRules(values: RulesValues): Record<string, string> {
  const errors: Record<string, string> = {};
  const configured = new Set<RuleEventType>();
  values.ruleEvents.forEach((event, index) => {
    const at = `ruleEvents.${String(index)}`;
    if (configured.has(event.eventType)) {
      errors[`${at}.weight`] = `${RULE_EVENT_LABEL[event.eventType]} is listed twice.`;
    }
    configured.add(event.eventType);
    const weight = decimal(event.weight);
    if (blank(event.weight)) errors[`${at}.weight`] = 'Enter a weight from 0 to 100.';
    else if (Number.isNaN(weight) || weight > 100) {
      errors[`${at}.weight`] = 'Enter a weight from 0 to 100 with at most two decimals.';
    }
  });
  const anyWeight = values.ruleEvents.some((event) => decimal(event.weight) > 0);
  const anyViolation = values.ruleEvents.some((event) => event.countsAsViolation);

  if (values.ruleThresholds.length > MAX_RULE_THRESHOLDS) {
    errors.ruleThresholds = `Use at most ${String(MAX_RULE_THRESHOLDS)} thresholds.`;
  }
  const seen = new Set<string>();
  values.ruleThresholds.forEach((threshold, index) => {
    const at = `ruleThresholds.${String(index)}`;
    if (threshold.metric === 'EVENT_COUNT') {
      if (threshold.eventType === '') errors[`${at}.eventType`] = 'Choose the event to count.';
      else if (!configured.has(threshold.eventType)) {
        errors[`${at}.eventType`] =
          `Add ${RULE_EVENT_LABEL[threshold.eventType]} to the weighted events first.`;
      }
    }
    if (threshold.metric === 'VIOLATION_COUNT' && !anyViolation) {
      errors[`${at}.value`] = 'No event counts as a violation. Mark at least one event first.';
    } else if (threshold.metric === 'SCORE_AT_OR_BELOW' && !anyWeight) {
      errors[`${at}.value`] = 'No event has a weight, so the score never drops.';
    } else if (blank(threshold.value)) {
      errors[`${at}.value`] = isCount(threshold.metric)
        ? 'Enter the count that triggers the action.'
        : 'Enter the score that triggers the action.';
    } else if (Number.isNaN(thresholdValue(threshold))) {
      errors[`${at}.value`] = isCount(threshold.metric)
        ? `Enter a whole number from 1 to ${String(MAX_RULE_COUNT)}.`
        : 'Enter a score from 0 to 99.99 with at most two decimals.';
    } else {
      const same = `${threshold.metric}|${threshold.eventType}|${String(thresholdValue(threshold))}`;
      if (seen.has(same)) errors[`${at}.value`] = 'Another threshold already uses this value.';
      seen.add(same);
    }
    if (threshold.message.trim().length > MAX_RULE_MESSAGE) {
      errors[`${at}.message`] = `Use ${String(MAX_RULE_MESSAGE)} characters or fewer.`;
    }
  });
  if (errors.ruleThresholds === undefined) {
    const milder = milderThreshold(values.ruleThresholds);
    if (milder) errors.ruleThresholds = milder;
  }
  return errors;
}

/**
 * Within one lane (one event type, all violations, or the score) a threshold reached later must
 * not be milder than one reached earlier: 3 tab switches → final warning, 5 → warning is refused.
 */
function milderThreshold(thresholds: readonly RuleThresholdValues[]): string | null {
  const lanes = new Map<string, { at: number; action: ViolationRuleAction }[]>();
  for (const threshold of thresholds) {
    const value = thresholdValue(threshold);
    if (Number.isNaN(value)) continue;
    const lane = `${threshold.metric}|${threshold.eventType}`;
    // The score falls: a lower score is reached later.
    const at = isCount(threshold.metric) ? value : -value;
    lanes.set(lane, [...(lanes.get(lane) ?? []), { at, action: threshold.action }]);
  }
  for (const entries of lanes.values()) {
    const ordered = [...entries].sort((a, b) => a.at - b.at);
    for (let index = 1; index < ordered.length; index += 1) {
      const earlier = ordered[index - 1];
      const later = ordered[index];
      if (earlier && later && rank(later.action) < rank(earlier.action)) {
        return `A later threshold cannot be milder than an earlier one (${String(Math.abs(earlier.at))}: ${RULE_ACTION_LABEL[earlier.action]}, ${String(Math.abs(later.at))}: ${RULE_ACTION_LABEL[later.action]}).`;
      }
    }
  }
  return null;
}

/** The request body's rules. Call only with values `validateRules` accepted. */
export function toViolationRules(values: RulesValues): ViolationRules {
  return {
    enabled: values.rulesEnabled,
    events: values.ruleEvents.map((event) => ({
      eventType: event.eventType,
      weight: decimal(event.weight),
      countsAsViolation: event.countsAsViolation,
    })),
    thresholds: values.ruleThresholds.map((threshold): ViolationThreshold => {
      const message = threshold.message.trim();
      return {
        id: threshold.id,
        metric: threshold.metric,
        ...(threshold.metric === 'EVENT_COUNT' && threshold.eventType !== ''
          ? { eventType: threshold.eventType }
          : {}),
        value: thresholdValue(threshold),
        action: threshold.action,
        ...(message === '' ? {} : { message }),
      };
    }),
  };
}

/** One readable line per threshold, e.g. "3 tab switches → Final warning". */
export function thresholdSummary(threshold: RuleThresholdValues): string {
  const action = RULE_ACTION_LABEL[threshold.action];
  const value = threshold.value.trim() === '' ? '?' : threshold.value.trim();
  switch (threshold.metric) {
    case 'EVENT_COUNT':
      return `${value} × ${threshold.eventType === '' ? 'event' : RULE_EVENT_LABEL[threshold.eventType]} → ${action}`;
    case 'VIOLATION_COUNT':
      return `${value} violations → ${action}`;
    case 'SCORE_AT_OR_BELOW':
      return `Integrity score ${value} or below → ${action}`;
  }
}

/** Event types not yet in the weighted list (for the "add event" picker). */
export function unusedEventTypes(events: readonly RuleEventValues[]): RuleEventType[] {
  const used = new Set(events.map((event) => event.eventType));
  return RULE_EVENT_TYPES.filter((type) => !used.has(type));
}

/** Maps `violationRules.events.N.weight` and friends to the form's paths. */
export function ruleFormField(field: string): string | null {
  if (!field.startsWith('violationRules')) return null;
  const event = /^violationRules\.events\.(\d+)/.exec(field);
  if (event) return `ruleEvents.${event[1] ?? '0'}.weight`;
  const threshold = /^violationRules\.thresholds\.(\d+)\.(\w+)/.exec(field);
  if (threshold) {
    const part = threshold[2] ?? 'value';
    return `ruleThresholds.${threshold[1] ?? '0'}.${part === 'eventType' || part === 'message' ? part : 'value'}`;
  }
  return 'ruleThresholds';
}

/** True when the rules part of the form has a control for this path. */
export function isRuleField(path: string, values: RulesValues): boolean {
  if (path === 'ruleThresholds') return true;
  const event = /^ruleEvents\.(\d+)\.weight$/.exec(path);
  if (event) return Number(event[1]) < values.ruleEvents.length;
  const threshold = /^ruleThresholds\.(\d+)\.(value|eventType|message)$/.exec(path);
  return threshold ? Number(threshold[1]) < values.ruleThresholds.length : false;
}

/** A readable name for a rules path, e.g. "Threshold 2: Value". */
export function ruleFieldLabel(path: string): string | null {
  if (path === 'ruleThresholds') return 'Violation thresholds';
  const event = /^ruleEvents\.(\d+)\.weight$/.exec(path);
  if (event) return `Weighted event ${String(Number(event[1]) + 1)}: Weight`;
  const threshold = /^ruleThresholds\.(\d+)\.(\w+)$/.exec(path);
  if (threshold) {
    const part = { value: 'Value', eventType: 'Event', message: 'Message' }[threshold[2] ?? ''];
    return `Threshold ${String(Number(threshold[1]) + 1)}: ${part ?? 'Value'}`;
  }
  return null;
}
