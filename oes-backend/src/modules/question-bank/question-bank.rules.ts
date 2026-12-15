/**
 * Pure rules of question bank review (no database, no HTTP): which review decisions a question
 * can take, and which fields may still change once it is approved.
 *
 * Only APPROVED, active questions may enter a template or an exam paper (exam-templates
 * validation, the exam runner and a database trigger all check it). Bulk import saves questions
 * as PENDING_REVIEW; this module is the step that moves them on.
 */

export const REVIEW_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_DECISIONS = ['APPROVE', 'REJECT'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const QUESTION_BANK_LIMITS = {
  /** Questions per review request. */
  maxReviewBatch: 500,
  maxReasonLength: 500,
  maxStemLength: 5000,
  maxExplanationLength: 5000,
  maxTopicLength: 100,
  /** Topics in one `topic` filter (comma separated). */
  maxTopicFilters: 20,
  maxSearchLength: 200,
  maxMarks: 1000,
  /** Distinct topics returned by the options endpoint. */
  maxTopicOptions: 500,
  /** Stem characters in a list item; the detail has the whole text. */
  stemPreviewLength: 300,
} as const;

/** Why a question in a review batch was left unchanged. */
export const SKIP_REASONS = {
  ALREADY_APPROVED: 'The question is already approved.',
  ALREADY_REJECTED: 'The question is already rejected.',
  APPROVED_LOCKED:
    'An approved question cannot be rejected: exams may already use it. Deactivate it instead.',
  NOT_FOUND: 'The question was not found.',
} as const;
export type SkipReason = keyof typeof SKIP_REASONS;

export type Transition =
  | { readonly ok: true; readonly next: 'APPROVED' | 'REJECTED' }
  | { readonly ok: false; readonly reason: SkipReason };

/**
 * The status a decision moves a question to, or why it does not apply:
 * PENDING_REVIEW / DRAFT → APPROVED or REJECTED; REJECTED → APPROVED. An approved question is
 * never rejected (papers and results may already rely on it); it can only be deactivated.
 */
export function reviewTransition(current: ReviewStatus, decision: ReviewDecision): Transition {
  if (decision === 'APPROVE') {
    return current === 'APPROVED'
      ? { ok: false, reason: 'ALREADY_APPROVED' }
      : { ok: true, next: 'APPROVED' };
  }
  if (current === 'APPROVED') return { ok: false, reason: 'APPROVED_LOCKED' };
  if (current === 'REJECTED') return { ok: false, reason: 'ALREADY_REJECTED' };
  return { ok: true, next: 'REJECTED' };
}

/** Fields an edit may change (camelCase, as in the request body). */
export const EDITABLE_FIELDS = [
  'stem',
  'explanation',
  'difficulty',
  'topic',
  'examLevelId',
  'marks',
  'isActive',
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

/**
 * The fields of an edit that the question's status does not allow. An approved question may only
 * be activated or deactivated: the exam runner and evaluation read its text and answer key live,
 * so changing them would alter papers and results that already use it.
 */
export function lockedFields(
  status: ReviewStatus,
  fields: readonly EditableField[],
): EditableField[] {
  if (status !== 'APPROVED') return [];
  return fields.filter((field) => field !== 'isActive');
}

/** Topics compare as the exam runner compares them: trimmed and case-insensitive. */
export const normalizeTopic = (topic: string) => topic.trim().toLowerCase();

/** Splits a comma-separated topic filter into distinct, normalized topics. */
export function parseTopicFilter(value: string | undefined): string[] {
  if (value === undefined) return [];
  return [...new Set(value.split(',').map(normalizeTopic).filter(Boolean))];
}

/** Escapes `%`, `_` and `\` so user text is matched literally by `ilike`. */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, (match) => `\\${match}`);
