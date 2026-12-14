import type { ReviewDecision, StoredReviewStatus } from './result-review.tables.js';

/**
 * Pure rules of result review and publication (docs/result-review-api.md). No I/O here, so the
 * status model, the allowed transitions and the readiness wording are unit tested on their own.
 */

/**
 * The review status an admin sees for one attempt. Derived on read from the attempt, its
 * result, the stored decision and the proctoring flags (never stored as such):
 *
 * - PENDING_EVALUATION: no completed evaluation (or result row) yet.
 * - PENDING_REVIEW: flagged by proctoring (see `needsReview`) and no decision taken. Blocks
 *   publication of its scope.
 * - READY_TO_PUBLISH: evaluated, not flagged, no decision needed.
 * - APPROVED / WITHHELD / DISQUALIFIED: an admin decision.
 * - PUBLISHED: visible to the student.
 *
 * An attempt disqualified during the exam (`exam_attempts.status = DISQUALIFIED`) also reads as
 * DISQUALIFIED: it is never evaluated, ranked or published.
 */
export const REVIEW_STATUSES = [
  'PENDING_EVALUATION',
  'PENDING_REVIEW',
  'READY_TO_PUBLISH',
  'APPROVED',
  'WITHHELD',
  'DISQUALIFIED',
  'PUBLISHED',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Highest proctoring severity counted as a flag (INFO events are never flags). */
export const FLAG_SEVERITIES = ['WARNING', 'CRITICAL'] as const;
export type FlagSeverity = (typeof FLAG_SEVERITIES)[number];

export interface StatusFacts {
  readonly attemptDisqualified: boolean;
  readonly evaluated: boolean;
  readonly resultStatus: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD' | null;
  readonly reviewStatus: StoredReviewStatus | null;
  readonly needsReview: boolean;
}

export function reviewStatusOf(facts: StatusFacts): ReviewStatus {
  if (facts.attemptDisqualified) return 'DISQUALIFIED';
  if (!facts.evaluated || facts.resultStatus === null) return 'PENDING_EVALUATION';
  if (facts.resultStatus === 'PUBLISHED') return 'PUBLISHED';
  if (facts.reviewStatus) return facts.reviewStatus;
  // A result withheld by an older flow (before review decisions existed) stays withheld.
  if (facts.resultStatus === 'WITHHELD') return 'WITHHELD';
  return facts.needsReview ? 'PENDING_REVIEW' : 'READY_TO_PUBLISH';
}

/**
 * An attempt must be reviewed before its scope can be published when a proctoring rule flagged
 * it for review (`proctoring_review_status = FLAGGED`) or it has at least one CRITICAL event.
 * WARNING events alone are shown as flags but do not block (to confirm with the business).
 */
export function needsReview(input: { flaggedByRules: boolean; criticalFlags: number }): boolean {
  return input.flaggedByRules || input.criticalFlags > 0;
}

/** Which decisions are allowed from each status. Empty = no decision possible here. */
const TRANSITIONS: Readonly<Record<ReviewStatus, readonly ReviewDecision[]>> = {
  PENDING_EVALUATION: [],
  PENDING_REVIEW: ['APPROVE', 'WITHHOLD', 'DISQUALIFY'],
  READY_TO_PUBLISH: ['APPROVE', 'WITHHOLD', 'DISQUALIFY'],
  APPROVED: ['WITHHOLD', 'DISQUALIFY'],
  WITHHELD: ['APPROVE', 'DISQUALIFY'],
  // Reversing a disqualification needs a correction workflow that is not built.
  DISQUALIFIED: [],
  // A published result is changed only through re-evaluation, not here.
  PUBLISHED: [],
};

export function allowedDecisions(status: ReviewStatus): readonly ReviewDecision[] {
  return TRANSITIONS[status];
}

export const DECISION_RESULT: Readonly<Record<ReviewDecision, StoredReviewStatus>> = {
  APPROVE: 'APPROVED',
  WITHHOLD: 'WITHHELD',
  DISQUALIFY: 'DISQUALIFIED',
};

/** WITHHOLD and DISQUALIFY need a reason; APPROVE may have one. */
export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;

export function reasonRequired(decision: ReviewDecision): boolean {
  return decision !== 'APPROVE';
}

/** Withheld and disqualified results are left out of ranking, qualification and leaderboard. */
export function excludedFromPopulation(status: ReviewStatus | StoredReviewStatus | null): boolean {
  return status === 'WITHHELD' || status === 'DISQUALIFIED';
}

/** The `results.status` a decision leaves: hidden for WITHHELD/DISQUALIFIED, else provisional. */
export function resultStatusAfter(decision: ReviewDecision): 'PROVISIONAL' | 'WITHHELD' {
  return decision === 'APPROVE' ? 'PROVISIONAL' : 'WITHHELD';
}

// --- publication ------------------------------------------------------------------------------

/** How far ahead a publication may be scheduled. */
export const MAX_SCHEDULE_DAYS = 90;
/** A scheduled time must be at least this far in the future when it is created. */
export const MIN_SCHEDULE_LEAD_MS = 60_000;
/** A PROCESSING publication locked longer than this (crashed process) is failed by the sweep. */
export const STUCK_PUBLICATION_MS = 10 * 60_000;
/** Notifications sent per batch by the notification job. */
export const NOTIFY_BATCH = 200;
/** A notification that failed this many times is left for an operator (it stays un-notified). */
export const NOTIFY_MAX_ATTEMPTS = 5;

export interface ScopeCounts {
  /** Finished attempts in the scope (evaluated or not, including disqualified ones). */
  readonly total: number;
  readonly pendingEvaluation: number;
  readonly pendingReview: number;
  /** Evaluated, not excluded and not yet published: what this publication would release. */
  readonly toPublish: number;
  readonly alreadyPublished: number;
  readonly withheld: number;
  readonly disqualified: number;
}

/**
 * Blocking reasons of one scope, in the order an admin should fix them. `examBlockers` are the
 * exam-wide evaluation and ranking reasons (rankings span every category, so they always apply).
 * Empty = ready.
 */
export function scopeBlockers(counts: ScopeCounts, examBlockers: readonly string[]): string[] {
  const blockers: string[] = [];
  if (counts.pendingReview > 0) {
    blockers.push(
      `Results cannot be published because ${plural(counts.pendingReview, 'attempt is', 'attempts are')} still pending review.`,
    );
  }
  if (counts.pendingEvaluation > 0) {
    blockers.push(
      `${plural(counts.pendingEvaluation, 'attempt has', 'attempts have')} not finished evaluation.`,
    );
  }
  for (const blocker of examBlockers) if (!blockers.includes(blocker)) blockers.push(blocker);
  return blockers;
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** Validates a schedule time against `now`; returns the problem or null. */
export function scheduleProblem(publishAt: Date, now: Date): string | null {
  if (Number.isNaN(publishAt.getTime())) return 'Use a valid date and time.';
  if (publishAt.getTime() < now.getTime() + MIN_SCHEDULE_LEAD_MS) {
    return 'Choose a time at least one minute in the future.';
  }
  if (publishAt.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) {
    return `Choose a time within ${String(MAX_SCHEDULE_DAYS)} days.`;
  }
  return null;
}

/** The five score bands of the dashboard's distribution, on the percentage. */
export const SCORE_BANDS = [
  { range: '0-20%', max: 20 },
  { range: '21-40%', max: 40 },
  { range: '41-60%', max: 60 },
  { range: '61-80%', max: 80 },
  { range: '81-100%', max: 100 },
] as const;

/** The band index of a percentage: (0, 20] → 0 … with 0 itself in the first band. */
export function bandOf(percentage: number): number {
  for (const [index, band] of SCORE_BANDS.entries()) {
    if (percentage <= band.max) return index;
  }
  return SCORE_BANDS.length - 1;
}

/** One line of the student notification; the level comes from the exam (never hardcoded). */
export function publicationMessage(levelName: string | null): { title: string; message: string } {
  const what = levelName ? `${levelName} examination result` : 'examination result';
  return {
    title: 'Your result is published',
    message: `Your ${what} has been published. View your result to see your score, ranking and qualification status.`,
  };
}
