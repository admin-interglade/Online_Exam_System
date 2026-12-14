import { AppError } from '../../common/errors/app-error.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { DbExecutor } from '../../database/transaction.js';
import type { AuditInput } from '../../observability/audit/audit-service.js';
import {
  actionRank,
  DEFAULT_PROCTORING_RETENTION,
  PROCTORING_RETENTION_SETTING,
  type ViolationRuleAction,
} from '../system-settings/index.js';

import { type AttemptRow, ExamRunnerRepository } from './exam-runner.repository.js';
import { MAX_PROCTOR_EVENTS, type RecordedEventType } from './exam-runner.rules.js';
import { finalizeExamAttempt, type FinalizeOutcome } from './exam-submission.js';
import { retentionUntil as retentionFrom } from './proctor-ingestion.js';
import {
  countsAsViolation,
  DEFAULT_ACTION_MESSAGES,
  effectiveRules,
  type EvaluationState,
  type Firing,
  type Severity,
  step,
  violationTypesOf,
} from './rule-engine.js';

/** The organization's retention for proctoring evidence, in days (`proctoring.retention`). */
export async function proctoringRetention(
  settings: TenantSettingsProvider,
  scope: { organizationId: string; schoolId: string | null },
): Promise<{ eventDays: number; snapshotDays: number }> {
  const override = await settings.get(
    scope,
    PROCTORING_RETENTION_SETTING.key,
    PROCTORING_RETENTION_SETTING.schema,
  );
  return { ...DEFAULT_PROCTORING_RETENTION, ...override };
}

/**
 * Locks the student's attempt for a write and checks it is still running (it may have been
 * submitted since it was read). Throws ATTEMPT_NOT_ACTIVE otherwise.
 */
export async function lockRunningAttempt(
  trx: DbExecutor,
  attemptId: string,
  userId: string,
): Promise<AttemptRow> {
  const locked = await new ExamRunnerRepository(trx).findOwned(attemptId, userId, true);
  if (locked?.status !== 'IN_PROGRESS') throw new AppError('ATTEMPT_NOT_ACTIVE');
  return locked;
}

/** The server's violation count of an attempt (from the stored events). */
export async function attemptViolationCount(
  executor: DbExecutor,
  attempt: {
    id: string;
    proctoring_policy: Record<string, unknown> | null;
    violation_rules: Record<string, unknown> | null;
  },
): Promise<number> {
  const types = violationTypesOf(effectiveRules(attempt));
  return (await new ExamRunnerRepository(executor).proctorCounts(attempt.id, types)).violations;
}

/** One event to store for an attempt (a browser report or a detection from a snapshot). */
export interface RecordableEvent {
  readonly type: RecordedEventType;
  /** Already clamped into the attempt by the caller. */
  readonly occurredAt: Date;
  readonly details: Record<string, string | number | boolean>;
  readonly clientEventId?: string | null;
  readonly clientOccurredAt?: Date | null;
  readonly snapshotId?: string | null;
  /** A detection's confidence, 0 to 1. */
  readonly confidence?: number | null;
  /** The question on screen (checked against the attempt by the caller). */
  readonly questionId?: string | null;
  readonly sectionPosition?: number | null;
  /** The browser's id of the snapshot it took for this event. */
  readonly clientSnapshotRef?: string | null;
}

export type RuleActionNotice = {
  readonly action: ViolationRuleAction;
  /** What the student is told (the rule's message, else the default for the action). */
  readonly message: string;
};

export interface RecordedEvents {
  /** The severity of each event that was stored (events past the cap are not). */
  readonly stored: readonly {
    id: string;
    type: RecordedEventType;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
  }[];
  /** The server's violation count of the attempt after these events. */
  readonly violationCount: number;
  /** Set when an AUTO_SUBMIT threshold ended the attempt. */
  readonly forced: FinalizeOutcome | null;
  /** The actions the student is told about, in the order they fired (none for late events). */
  readonly actions: readonly RuleActionNotice[];
  /** Whether the attempt is paused after these events. */
  readonly paused: boolean;
  readonly integrityScore: number;
  /** Audit events to record after the transaction commits (one per threshold evaluation). */
  readonly audit: readonly AuditInput[];
}

/** The attempt as the recording reads it: locked by the caller, with its captured rules. */
export interface RecordingAttempt {
  readonly id: string;
  readonly organization_id: string;
  readonly proctoring_policy: Record<string, unknown> | null;
  readonly violation_rules: Record<string, unknown> | null;
  readonly integrity_score: string | number;
  readonly proctoring_review_status: string;
  readonly paused_at: Date | null;
}

/**
 * Stores events of an attempt and evaluates them against the rules it captured at start
 * (docs/proctoring-rules-api.md): each event takes its weight off the integrity score, and each
 * threshold it reaches fires once (a FLAG marks the attempt for review, PAUSE freezes it, an
 * AUTO_SUBMIT finalizes it in the same transaction, warnings go back to the student). The caller
 * holds the attempt's row lock, so concurrent batches are evaluated one after the other, and the
 * evaluation rows' unique (attempt, threshold) key keeps a replay from acting twice.
 */
export async function recordAttemptEvents(
  trx: DbExecutor,
  input: {
    attempt: RecordingAttempt;
    events: readonly RecordableEvent[];
    sessionId: string | null;
    now: Date;
    timeZone: string;
    /** Days the events are kept (`proctoring.retention`). */
    retentionDays: number;
    /** Browser and device details sent with the events. */
    device?: Record<string, string | number | boolean> | null;
    /**
     * The attempt has ended and these are events the browser buffered before the end: they are
     * stored and scored for review, and may still flag it; nothing else acts on them.
     */
    late?: boolean;
  },
): Promise<RecordedEvents> {
  const repository = new ExamRunnerRepository(trx);
  const { attempt } = input;
  const effective = effectiveRules(attempt);
  const counts = await repository.eventTypeCounts(attempt.id);
  const state: EvaluationState = {
    counts,
    violations: [...counts].reduce(
      (sum, [type, n]) => sum + (countsAsViolation(effective, type) ? n : 0),
      0,
    ),
    score: Number(attempt.integrity_score),
    fired: await repository.firedThresholds(attempt.id),
    flagged: attempt.proctoring_review_status === 'FLAGGED',
  };
  let total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const startScore = state.score;
  const stored: { id: string; type: RecordedEventType; severity: Severity }[] = [];
  const firings: { firing: Firing; eventId: string }[] = [];
  const retentionUntil = retentionFrom(input.now, input.retentionDays);
  for (const event of input.events) {
    if (total >= MAX_PROCTOR_EVENTS) break;
    const outcome = step(effective, state, event.type);
    const id = await repository.insertProctorEvent({
      organizationId: attempt.organization_id,
      attemptId: attempt.id,
      type: event.type,
      severity: outcome.severity,
      occurredAt: event.occurredAt,
      details: event.details,
      retentionUntil,
      sessionId: input.sessionId,
      clientEventId: event.clientEventId ?? null,
      clientOccurredAt: event.clientOccurredAt ?? null,
      snapshotId: event.snapshotId ?? null,
      confidence: event.confidence ?? null,
      questionId: event.questionId ?? null,
      sectionPosition: event.sectionPosition ?? null,
      clientSnapshotRef: event.clientSnapshotRef ?? null,
      device: input.device ?? null,
      weight: outcome.weight,
      scoreAfter: outcome.scoreAfter,
    });
    stored.push({ id, type: event.type, severity: outcome.severity });
    for (const firing of outcome.firings) firings.push({ firing, eventId: id });
    total += 1;
  }
  if (!input.late && stored.length > 0) await repository.touch(attempt.id, input.now);

  const actions: RuleActionNotice[] = [];
  const audit: AuditInput[] = [];
  let paused = attempt.paused_at !== null;
  let pause: { at: Date; reason: string } | null = null;
  let flaggedAt: Date | null = null;
  let submitAt: { firing: Firing } | null = null;
  for (const { firing, eventId } of firings) {
    const { threshold } = firing;
    const message = threshold.message ?? DEFAULT_ACTION_MESSAGES[threshold.action];
    let skipped: string | null = null;
    if (input.late && threshold.action !== 'FLAG_FOR_REVIEW') skipped = 'ATTEMPT_ENDED';
    else if (threshold.action === 'PAUSE' && (paused || submitAt)) skipped = 'ALREADY_PAUSED';
    else if (threshold.action === 'AUTO_SUBMIT' && submitAt) skipped = 'ALREADY_SUBMITTED';

    if (skipped === null) {
      // Anything from a review flag up also puts the attempt in the review queue.
      if (actionRank(threshold.action) >= actionRank('FLAG_FOR_REVIEW')) flaggedAt = input.now;
      if (threshold.action === 'PAUSE') {
        paused = true;
        pause = { at: input.now, reason: message };
      }
      if (threshold.action === 'AUTO_SUBMIT') submitAt = { firing };
      if (!input.late) actions.push({ action: threshold.action, message });
    }
    const inserted = await repository.insertRuleEvaluation({
      organizationId: attempt.organization_id,
      attemptId: attempt.id,
      thresholdId: threshold.id,
      metric: threshold.metric,
      eventType: threshold.eventType ?? null,
      thresholdValue: threshold.value,
      observedValue: firing.observed,
      action: threshold.action,
      outcome: skipped === null ? 'APPLIED' : 'SKIPPED',
      outcomeReason: skipped,
      message,
      triggeringEventId: eventId,
      scoreAfter: firing.scoreAfter,
      rulesSource: effective.source,
      retentionUntil,
    });
    if (!inserted) continue;
    audit.push({
      action: 'exam-attempts.proctoring-rule-triggered',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      actor: { type: 'system', id: null },
      tenant: { organizationId: attempt.organization_id },
      metadata: {
        thresholdId: threshold.id,
        metric: threshold.metric,
        ...(threshold.eventType ? { eventType: threshold.eventType } : {}),
        threshold: threshold.value,
        observed: firing.observed,
        action: threshold.action,
        result: skipped === null ? 'APPLIED' : 'SKIPPED',
        ...(skipped ? { reason: skipped } : {}),
        scoreAfter: firing.scoreAfter,
        rulesSource: effective.source,
        triggeringEventId: eventId,
      },
    });
  }

  if (state.score !== startScore || flaggedAt || pause) {
    await repository.updateIntegrity(attempt.id, { score: state.score, flaggedAt, pause });
    if (state.score !== startScore) {
      audit.push({
        action: 'exam-attempts.integrity-score-changed',
        outcome: 'success',
        resource: { type: 'exam-attempt', id: attempt.id },
        actor: { type: 'system', id: null },
        tenant: { organizationId: attempt.organization_id },
        metadata: { from: startScore, to: state.score, events: stored.length },
      });
    }
  }

  let forced: FinalizeOutcome | null = null;
  if (submitAt) {
    const { threshold, observed } = submitAt.firing;
    forced = await finalizeExamAttempt(trx, {
      attemptId: attempt.id,
      submissionType: 'PROCTOR_FORCED',
      actor: { type: 'SYSTEM', id: null },
      now: input.now,
      timeZone: input.timeZone,
      reasonCode: 'PROCTORING_VIOLATION_THRESHOLD',
      reason: 'Configured proctoring violation threshold exceeded',
      details: {
        thresholdId: threshold.id,
        metric: threshold.metric,
        threshold: threshold.value,
        observed,
        violationCount: state.violations,
        integrityScore: state.score,
        action: threshold.action,
      },
    });
  }
  return {
    stored,
    violationCount: state.violations,
    forced,
    actions,
    paused: paused && forced === null,
    integrityScore: state.score,
    audit,
  };
}
