import { type RuleAction } from '@/types/proctoring-review';

export const RULE_ACTION_LABEL: Readonly<Record<RuleAction, string>> = {
  WARN: 'Warning',
  FINAL_WARNING: 'Final warning',
  FLAG_FOR_REVIEW: 'Flag for review',
  PAUSE: 'Pause',
  AUTO_SUBMIT: 'Automatic submission',
};

const METRIC_LABEL: Readonly<Record<string, string>> = {
  EVENT_COUNT: 'events',
  VIOLATION_COUNT: 'violations',
  SCORE_AT_OR_BELOW: 'integrity score',
};

const SKIP_REASON: Readonly<Record<string, string>> = {
  ATTEMPT_ENDED: 'the attempt had already ended',
  ALREADY_PAUSED: 'the attempt was already paused',
  ALREADY_SUBMITTED: 'the attempt was already being submitted',
};

/** Words for an event type: TAB_SWITCH → "Tab switch". */
export function eventLabel(type: string): string {
  const words = type.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "3 × Tab switch reached 3" / "Integrity score 58 (at or below 60)". */
export function evaluationText(evaluation: {
  metric: string;
  eventType: string | null;
  thresholdValue: number;
  observedValue: number;
}): string {
  if (evaluation.metric === 'SCORE_AT_OR_BELOW') {
    return `Integrity score ${String(evaluation.observedValue)} (at or below ${String(evaluation.thresholdValue)})`;
  }
  const what =
    evaluation.metric === 'EVENT_COUNT' && evaluation.eventType
      ? eventLabel(evaluation.eventType)
      : (METRIC_LABEL[evaluation.metric] ?? 'events');
  return `${String(evaluation.observedValue)} × ${what} (threshold ${String(evaluation.thresholdValue)})`;
}

export function skipText(reason: string | null): string {
  return reason ? `Not applied: ${SKIP_REASON[reason] ?? reason.toLowerCase()}.` : 'Not applied.';
}

/** The score's tone: green from 80, amber from 50, red below. */
export function scoreTone(score: number): 'success' | 'warning' | 'error' {
  if (score >= 80) return 'success';
  return score >= 50 ? 'warning' : 'error';
}

export const dateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '—';

export function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${String(minutes)} min ${String(seconds % 60)} s` : `${String(seconds)} s`;
}
