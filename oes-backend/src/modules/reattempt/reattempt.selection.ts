import type { QuestionReusePolicy, ReuseFallback } from './reattempt.tables.js';

/**
 * Fresh-question selection for a re-attempt (docs/reattempt-api.md, decisions 9 and 10). Pure:
 * the exam runner draws the candidates from the database and asks these functions what may be
 * served. Correct answers never take part.
 */

/** The selection policy of an attempt, from the rule in force (or the defaults). */
export interface SelectionPolicy {
  readonly policy: QuestionReusePolicy;
  readonly fallback: ReuseFallback;
  /** Most questions that may repeat in one attempt (ALLOW_LIMITED_REUSE only). */
  readonly limitedReuseCount: number;
  readonly ruleId: string | null;
  readonly ruleVersion: number;
}

/** What the student has already seen at this level: question id -> the latest exposure. */
export type SeenQuestions = ReadonlyMap<string, Date>;

/** A policy and the questions to keep away from the student. */
export interface SelectionContext extends SelectionPolicy {
  readonly seen: SeenQuestions;
}

/** Stored on the attempt (`exam_attempts.question_selection`). */
export interface SelectionRecord {
  readonly policy: QuestionReusePolicy;
  readonly fallback: ReuseFallback;
  readonly ruleId: string | null;
  readonly ruleVersion: number;
  readonly excludedQuestionCount: number;
  readonly reusedQuestionIds: readonly string[];
  readonly insufficient: false;
}

/** Whether previously seen questions must be kept out of this attempt. */
export function exclusionActive(context: SelectionContext | undefined): boolean {
  return (
    context !== undefined && context.policy === 'EXCLUDE_PREVIOUSLY_SEEN' && context.seen.size > 0
  );
}

/** A question that matches a section but was seen before. */
export interface ReuseCandidate {
  readonly questionId: string;
  readonly lastSeenAt: Date;
}

export type ReusePlan =
  | { readonly kind: 'FILLED'; readonly reused: readonly string[] }
  /** Even every seen question cannot fill the section: the exam itself is not ready. */
  | { readonly kind: 'NOT_READY' }
  /** Not enough new questions, and the fallback does not allow enough reuse. */
  | { readonly kind: 'INSUFFICIENT' };

/** Oldest exposure first; ties by id so the same facts always give the same plan. */
function byLeastRecentlySeen(a: ReuseCandidate, b: ReuseCandidate): number {
  return (
    a.lastSeenAt.getTime() - b.lastSeenAt.getTime() || a.questionId.localeCompare(b.questionId)
  );
}

/**
 * A section is `shortfall` questions short after excluding what the student has seen. `STRICT`:
 * never reuse. `ALLOW_LIMITED_REUSE`: take the least recently seen candidates, within what is left
 * of the attempt's budget (`limit` minus the questions already reused in earlier sections).
 */
export function fillShortfall(input: {
  readonly shortfall: number;
  readonly candidates: readonly ReuseCandidate[];
  readonly fallback: ReuseFallback;
  readonly limit: number;
  readonly alreadyReused: number;
}): ReusePlan {
  if (input.shortfall <= 0) return { kind: 'FILLED', reused: [] };
  if (input.candidates.length < input.shortfall) return { kind: 'NOT_READY' };
  if (input.fallback !== 'ALLOW_LIMITED_REUSE') return { kind: 'INSUFFICIENT' };
  if (input.shortfall > Math.max(0, input.limit - input.alreadyReused)) {
    return { kind: 'INSUFFICIENT' };
  }
  const reused = [...input.candidates]
    .sort(byLeastRecentlySeen)
    .slice(0, input.shortfall)
    .map((candidate) => candidate.questionId);
  return { kind: 'FILLED', reused };
}

export type FixedPaperPlan =
  | { readonly kind: 'FRESH' }
  | { readonly kind: 'REUSED'; readonly reused: readonly string[] }
  | { readonly kind: 'INSUFFICIENT' };

/**
 * A paper that is the same for everybody (the exam's own questions, or a shared cached paper):
 * the student may have seen some of it. Strict exclusion refuses; limited reuse allows up to the
 * limit and lists what repeats (never silent).
 */
export function planFixedPaper(
  questionIds: readonly string[],
  context: SelectionContext,
): FixedPaperPlan {
  const repeated = [...new Set(questionIds)]
    .filter((id) => context.seen.has(id))
    .sort((a, b) => {
      const seenA = context.seen.get(a)?.getTime() ?? 0;
      const seenB = context.seen.get(b)?.getTime() ?? 0;
      return seenA - seenB || a.localeCompare(b);
    });
  if (repeated.length === 0) return { kind: 'FRESH' };
  if (context.fallback === 'ALLOW_LIMITED_REUSE' && repeated.length <= context.limitedReuseCount) {
    return { kind: 'REUSED', reused: repeated };
  }
  return { kind: 'INSUFFICIENT' };
}

export function selectionRecord(
  context: SelectionContext,
  reusedQuestionIds: readonly string[],
): SelectionRecord {
  return {
    policy: context.policy,
    fallback: context.fallback,
    ruleId: context.ruleId,
    ruleVersion: context.ruleVersion,
    excludedQuestionCount: context.seen.size,
    reusedQuestionIds,
    insufficient: false,
  };
}
