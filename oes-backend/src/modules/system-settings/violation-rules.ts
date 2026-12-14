import { z } from 'zod';

/**
 * Configurable proctoring violation rules of an exam template version
 * (docs/proctoring-rules-api.md). Every event type can carry a weight (points taken off the
 * attempt's integrity score, which starts at 100) and count as a violation or not; thresholds
 * trigger an action once per attempt.
 *
 * The event types repeat the exam runner's list (browser events and server detections), which this
 * module cannot import; a unit test keeps the two equal.
 */
export const RULE_EVENT_TYPES = [
  'FULLSCREEN_EXIT',
  'TAB_SWITCH',
  'WINDOW_BLUR',
  'COPY_PASTE',
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'NETWORK_LOST',
  'NETWORK_DISCONNECTED',
  'NETWORK_RECONNECTED',
  'OTHER',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
  'WINDOW_RESIZE',
  'PAGE_RELOAD',
  'MULTIPLE_DISPLAYS',
  'AUDIO_ACTIVITY',
  'NO_FACE',
  'MULTIPLE_FACES',
  'FACE_TURNED_AWAY',
  'FACE_MISMATCH',
] as const;
export type RuleEventType = (typeof RULE_EVENT_TYPES)[number];

/** From the mildest to the harshest. */
export const VIOLATION_RULE_ACTIONS = [
  'WARN',
  'FINAL_WARNING',
  'FLAG_FOR_REVIEW',
  'PAUSE',
  'AUTO_SUBMIT',
] as const;
export type ViolationRuleAction = (typeof VIOLATION_RULE_ACTIONS)[number];
export const actionRank = (action: ViolationRuleAction): number =>
  VIOLATION_RULE_ACTIONS.indexOf(action);

/**
 * EVENT_COUNT: stored events of one type reach `value`. VIOLATION_COUNT: events that count as
 * violations reach `value`. SCORE_AT_OR_BELOW: the integrity score falls to `value` or lower.
 */
export const VIOLATION_RULE_METRICS = [
  'EVENT_COUNT',
  'VIOLATION_COUNT',
  'SCORE_AT_OR_BELOW',
] as const;
export type ViolationRuleMetric = (typeof VIOLATION_RULE_METRICS)[number];

export const INITIAL_INTEGRITY_SCORE = 100;
/** Events stored per attempt at most (the exam runner's cap): a count threshold above it never fires. */
export const MAX_RULE_COUNT = 200;
export const MAX_RULE_EVENTS = RULE_EVENT_TYPES.length;
export const MAX_RULE_THRESHOLDS = 20;

const twoDecimals = (value: number) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

const ruleEventSchema = z.strictObject({
  eventType: z.enum(RULE_EVENT_TYPES),
  /** Points off the integrity score per event, 0 to 100 (2 decimals). */
  weight: z
    .number()
    .min(0, 'Use a weight from 0 to 100.')
    .max(100, 'Use a weight from 0 to 100.')
    .refine(twoDecimals, 'Use at most 2 decimals.'),
  countsAsViolation: z.boolean(),
});

const thresholdSchema = z.strictObject({
  /** Stable id of the rule (an attempt fires each id at most once). */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use 1 to 40 lowercase letters, digits and -'),
  metric: z.enum(VIOLATION_RULE_METRICS),
  /** EVENT_COUNT only. */
  eventType: z.enum(RULE_EVENT_TYPES).optional(),
  value: z.number(),
  action: z.enum(VIOLATION_RULE_ACTIONS),
  /** Shown to the student with a warning or pause (never the score); a default text otherwise. */
  message: z.string().trim().min(1).max(200).optional(),
});

export type ViolationRuleEvent = z.infer<typeof ruleEventSchema>;
export type ViolationThreshold = z.infer<typeof thresholdSchema>;

const ACTION_LABEL: Record<ViolationRuleAction, string> = {
  WARN: 'Warning',
  FINAL_WARNING: 'Final warning',
  FLAG_FOR_REVIEW: 'Flag for review',
  PAUSE: 'Pause',
  AUTO_SUBMIT: 'Auto-submit',
};

/** The group a threshold competes in, and where along it the threshold sits (harsher = later). */
function laneOf(threshold: ViolationThreshold): { lane: string; position: number } {
  return threshold.metric === 'SCORE_AT_OR_BELOW'
    ? { lane: 'SCORE', position: -threshold.value }
    : {
        lane: `${threshold.metric}:${threshold.eventType ?? ''}`,
        position: threshold.value,
      };
}

export const violationRulesSchema = z
  .strictObject({
    /** Off: events are recorded and weighed, no threshold acts. */
    enabled: z.boolean(),
    events: z.array(ruleEventSchema).max(MAX_RULE_EVENTS),
    thresholds: z.array(thresholdSchema).max(MAX_RULE_THRESHOLDS),
  })
  .superRefine((rules, context) => {
    const issue = (path: (string | number)[], message: string) => {
      context.addIssue({ code: 'custom', path, message });
    };
    const listed = new Map<string, ViolationRuleEvent>();
    rules.events.forEach((event, index) => {
      if (listed.has(event.eventType)) {
        issue(['events', index, 'eventType'], 'Each event type can be listed once.');
      }
      listed.set(event.eventType, event);
    });
    const anyViolation = rules.events.some((event) => event.countsAsViolation);
    const anyWeight = rules.events.some((event) => event.weight > 0);

    const ids = new Set<string>();
    const seen = new Map<string, number>();
    rules.thresholds.forEach((threshold, index) => {
      const at = (field: string) => ['thresholds', index, field];
      if (ids.has(threshold.id)) issue(at('id'), 'Each rule needs its own id.');
      ids.add(threshold.id);

      if (threshold.metric === 'EVENT_COUNT') {
        if (!threshold.eventType) issue(at('eventType'), 'Choose the event type to count.');
        else if (!listed.has(threshold.eventType)) {
          issue(at('eventType'), 'Add this event type to the monitored events first.');
        }
      } else if (threshold.eventType !== undefined) {
        issue(at('eventType'), 'Only an event-count rule names an event type.');
      }

      if (threshold.metric === 'SCORE_AT_OR_BELOW') {
        if (!(threshold.value >= 0 && threshold.value < 100) || !twoDecimals(threshold.value)) {
          issue(at('value'), 'Use a score from 0 to 99.99.');
        } else if (!anyWeight) {
          issue(at('value'), 'No monitored event has a weight, so the score never drops.');
        }
      } else if (
        !Number.isInteger(threshold.value) ||
        threshold.value < 1 ||
        threshold.value > MAX_RULE_COUNT
      ) {
        issue(at('value'), `Use a whole number from 1 to ${String(MAX_RULE_COUNT)}.`);
      } else if (threshold.metric === 'VIOLATION_COUNT' && !anyViolation) {
        issue(at('metric'), 'No monitored event counts as a violation.');
      }

      const key = `${threshold.metric}:${threshold.eventType ?? ''}:${String(threshold.value)}`;
      if (seen.has(key)) {
        issue(at('value'), `Rule ${String((seen.get(key) ?? 0) + 1)} has the same threshold.`);
      }
      seen.set(key, index);
    });

    // Along one metric, a threshold reached later must not do something milder than an earlier
    // one (3 tab switches -> auto-submit, 5 -> warning makes no sense).
    const lanes = new Map<
      string,
      { position: number; index: number; threshold: ViolationThreshold }[]
    >();
    rules.thresholds.forEach((threshold, index) => {
      const { lane, position } = laneOf(threshold);
      lanes.set(lane, [...(lanes.get(lane) ?? []), { position, index, threshold }]);
    });
    for (const entries of lanes.values()) {
      const ordered = [...entries].sort((a, b) => a.position - b.position);
      for (let i = 1; i < ordered.length; i += 1) {
        const earlier = ordered[i - 1];
        const later = ordered[i];
        if (!earlier || !later || earlier.position === later.position) continue;
        if (actionRank(later.threshold.action) < actionRank(earlier.threshold.action)) {
          issue(
            ['thresholds', later.index, 'action'],
            `A later threshold cannot be milder than an earlier one (${String(earlier.threshold.value)}: ${ACTION_LABEL[earlier.threshold.action]}, ${String(later.threshold.value)}: ${ACTION_LABEL[later.threshold.action]}).`,
          );
        }
      }
    }
  });
export type ViolationRules = z.infer<typeof violationRulesSchema>;
