import { isNumericCorrect, isNumericKey } from '../practice-tests/index.js';
import type { ScoringConfig } from '../system-settings/index.js';

/**
 * Pure scoring, qualification and ranking rules (docs/exam-evaluation-api.md): no database, no
 * HTTP. The service feeds them the attempt snapshot, the answers, the keys and the template's
 * scoring configuration. Rounding happens only when section and total scores are produced
 * (`scorePrecision`) and for the percentage (`percentagePrecision`); question marks stay exact
 * and percentages are computed from unrounded scores.
 */

export const JOB_KINDS = ['INITIAL', 'RE_EVALUATION'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export const JOB_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'RETRYING',
  'CANCELLED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Lower numbers are claimed first: the first evaluation of an attempt beats a re-evaluation. */
export const JOB_PRIORITY = { INITIAL: 100, RE_EVALUATION: 200 } as const;
export const DEFAULT_MAX_ATTEMPTS = 5;
/** A PROCESSING job older than this is assumed to belong to a dead worker and is reclaimed. */
export const STUCK_JOB_MS = 10 * 60_000;
export const RANKING_DEBOUNCE_MS = 30_000;

export class EvaluationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** False: retrying cannot help (the job goes straight to FAILED). */
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'EvaluationError';
  }
}

/** Retry delay: 15 s, 30 s, 60 s … capped at 15 minutes, with up to 25% jitter. */
export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const base = Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 15 * 60_000);
  return Math.round(base * (1 + random() * 0.25));
}

export function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

// --- question scoring ---------------------------------------------------------------------------

export interface QuestionInput {
  readonly questionId: string;
  readonly position: number;
  readonly sectionPosition: number;
  readonly sectionName: string;
  readonly type: string;
  /** Marks and negative marks of the attempt snapshot (already combined from the template). */
  readonly marks: number;
  readonly negativeMarks: number;
  readonly correctOptionIds: readonly string[];
  readonly answerKey: unknown;
  readonly answered: boolean;
  readonly selectedOptionIds: readonly string[];
  readonly numeric: number | null;
  readonly text: string | null;
}

export interface Rule {
  readonly marks: number;
  readonly negativeMarks: number;
}

export interface QuestionScore {
  readonly questionId: string;
  readonly position: number;
  readonly sectionPosition: number;
  readonly type: string;
  /** Null when unanswered (or the type could not be scored). */
  readonly isCorrect: boolean | null;
  readonly marksAwarded: number;
  readonly negativeMarks: number;
  readonly finalMarks: number;
  readonly maxMarks: number;
  readonly warning?: string;
}

export interface QuestionOutcome {
  readonly isCorrect: boolean | null;
  /** Marks earned (≥ 0, ≤ rule.marks). */
  readonly awarded: number;
  /** Marks deducted (≥ 0). */
  readonly deducted: number;
  readonly warning?: string;
}

/** One strategy per question type: adding a type means adding an evaluator, nothing else. */
export interface QuestionEvaluator {
  readonly type: string;
  evaluate(question: QuestionInput, rule: Rule, config: ScoringConfig): QuestionOutcome;
}

const unanswered: QuestionOutcome = { isCorrect: null, awarded: 0, deducted: 0 };

function choiceOutcome(correct: boolean, rule: Rule): QuestionOutcome {
  return correct
    ? { isCorrect: true, awarded: rule.marks, deducted: 0 }
    : { isCorrect: false, awarded: 0, deducted: rule.negativeMarks };
}

export const singleChoiceEvaluator: QuestionEvaluator = {
  type: 'SINGLE_CHOICE',
  evaluate(question, rule) {
    if (!question.answered) return unanswered;
    const [chosen] = question.selectedOptionIds;
    return choiceOutcome(
      chosen !== undefined &&
        question.selectedOptionIds.length === 1 &&
        question.correctOptionIds.includes(chosen),
      rule,
    );
  },
};

export const trueFalseEvaluator: QuestionEvaluator = {
  ...singleChoiceEvaluator,
  type: 'TRUE_FALSE',
};

export const numericEvaluator: QuestionEvaluator = {
  type: 'NUMERIC',
  evaluate(question, rule) {
    if (!question.answered) return unanswered;
    const correct =
      question.numeric !== null &&
      isNumericKey(question.answerKey) &&
      isNumericCorrect(question.answerKey, question.numeric);
    return choiceOutcome(correct, rule);
  },
};

/**
 * Multiple choice has no default strategy: without `scoring_config.multipleChoice` the question
 * scores 0 and is reported, so a wrong guess about the rules never changes a student's marks.
 */
export const multipleChoiceEvaluator: QuestionEvaluator = {
  type: 'MULTIPLE_CHOICE',
  evaluate(question, rule, config) {
    const strategy = config.multipleChoice;
    if (strategy === null) {
      return {
        isCorrect: null,
        awarded: 0,
        deducted: 0,
        warning: 'MULTIPLE_CHOICE_NOT_CONFIGURED',
      };
    }
    if (!question.answered) return unanswered;
    const correct = new Set(question.correctOptionIds);
    const chosen = new Set(question.selectedOptionIds);
    const right = [...chosen].filter((id) => correct.has(id)).length;
    const wrong = chosen.size - right;
    if (strategy === 'ALL_OR_NOTHING') {
      return choiceOutcome(wrong === 0 && right === correct.size && correct.size > 0, rule);
    }
    // PARTIAL_MARKING: a share per correct option, nothing once a wrong option is chosen.
    if (wrong > 0) return { isCorrect: false, awarded: 0, deducted: rule.negativeMarks };
    if (correct.size === 0 || right === 0)
      return { isCorrect: false, awarded: 0, deducted: rule.negativeMarks };
    return {
      isCorrect: right === correct.size,
      awarded: (rule.marks * right) / correct.size,
      deducted: 0,
    };
  },
};

export const DEFAULT_EVALUATORS: ReadonlyMap<string, QuestionEvaluator> = new Map(
  [singleChoiceEvaluator, trueFalseEvaluator, numericEvaluator, multipleChoiceEvaluator].map(
    (evaluator) => [evaluator.type, evaluator],
  ),
);

/**
 * The effective marks and negative marks of a question. Precedence, most specific first:
 * 1. the section override in `scoring_config.sections` (replaces the snapshot value);
 * 2. the attempt snapshot (`exam_attempt_questions`), which already holds the template's
 *    exam-level negative marking, the section's marks per question and any per-question value of
 *    a fixed exam question list.
 */
export function ruleFor(question: QuestionInput, config: ScoringConfig): Rule {
  const override = config.sections.find((section) => section.position === question.sectionPosition);
  return {
    marks: override?.marksPerQuestion ?? question.marks,
    negativeMarks: override?.negativeMarks ?? question.negativeMarks,
  };
}

export function evaluateQuestion(
  question: QuestionInput,
  config: ScoringConfig,
  evaluators: ReadonlyMap<string, QuestionEvaluator> = DEFAULT_EVALUATORS,
): QuestionScore {
  const rule = ruleFor(question, config);
  const evaluator = evaluators.get(question.type);
  const outcome = evaluator
    ? evaluator.evaluate(question, rule, config)
    : { isCorrect: null, awarded: 0, deducted: 0, warning: `UNSUPPORTED_TYPE:${question.type}` };
  // A question never earns more than its marks and never costs more than its negative marks.
  const awarded = Math.min(Math.max(outcome.awarded, 0), rule.marks);
  const deducted = Math.min(Math.max(outcome.deducted, 0), rule.negativeMarks);
  return {
    questionId: question.questionId,
    position: question.position,
    sectionPosition: question.sectionPosition,
    type: question.type,
    isCorrect: outcome.isCorrect,
    marksAwarded: awarded,
    negativeMarks: deducted,
    finalMarks: awarded - deducted,
    maxMarks: rule.marks,
    ...(outcome.warning ? { warning: outcome.warning } : {}),
  };
}

// --- section and total scores --------------------------------------------------------------------

export interface SectionScore {
  readonly position: number;
  readonly name: string;
  readonly maximumMarks: number;
  /** Stored (rounded) values. */
  readonly score: number;
  readonly percentage: number;
  readonly totalQuestions: number;
  readonly attempted: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly unanswered: number;
  /** Unrounded, for pass/fail decisions. */
  readonly rawScore: number;
  readonly rawPercentage: number;
}

export interface AttemptScore {
  readonly questions: readonly QuestionScore[];
  readonly sections: readonly SectionScore[];
  readonly maximumMarks: number;
  readonly score: number;
  readonly percentage: number;
  readonly rawScore: number;
  readonly rawPercentage: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly unanswered: number;
  readonly attempted: number;
  readonly warnings: readonly string[];
}

/** Scores every question, then the sections (floored at 0 unless negatives are allowed) and total. */
export function scoreAttempt(
  questions: readonly QuestionInput[],
  config: ScoringConfig,
  evaluators: ReadonlyMap<string, QuestionEvaluator> = DEFAULT_EVALUATORS,
): AttemptScore {
  const scored = questions.map((question) => evaluateQuestion(question, config, evaluators));
  const names = new Map<number, string>();
  for (const question of questions) names.set(question.sectionPosition, question.sectionName);
  const positions = [...names.keys()].sort((a, b) => a - b);

  const sections: SectionScore[] = positions.map((position) => {
    const own = scored.filter((item) => item.sectionPosition === position);
    const maximum = own.reduce((sum, item) => sum + item.maxMarks, 0);
    const sum = own.reduce((total, item) => total + item.finalMarks, 0);
    const bounded = Math.min(config.allowNegativeScores ? sum : Math.max(0, sum), maximum);
    return {
      position,
      name: names.get(position) ?? '',
      maximumMarks: roundTo(maximum, config.scorePrecision),
      score: roundTo(bounded, config.scorePrecision),
      percentage: maximum > 0 ? roundTo((bounded / maximum) * 100, config.percentagePrecision) : 0,
      totalQuestions: own.length,
      attempted: own.filter((item) => item.isCorrect !== null).length,
      correct: own.filter((item) => item.isCorrect === true).length,
      incorrect: own.filter((item) => item.isCorrect === false).length,
      unanswered: own.filter((item) => item.isCorrect === null).length,
      rawScore: bounded,
      rawPercentage: maximum > 0 ? (bounded / maximum) * 100 : 0,
    };
  });

  const maximumRaw = scored.reduce((sum, item) => sum + item.maxMarks, 0);
  const sumRaw = sections.reduce((sum, section) => sum + section.rawScore, 0);
  const totalRaw = Math.min(config.allowNegativeScores ? sumRaw : Math.max(0, sumRaw), maximumRaw);
  return {
    questions: scored,
    sections,
    maximumMarks: roundTo(maximumRaw, config.scorePrecision),
    score: roundTo(totalRaw, config.scorePrecision),
    percentage:
      maximumRaw > 0 ? roundTo((totalRaw / maximumRaw) * 100, config.percentagePrecision) : 0,
    rawScore: totalRaw,
    rawPercentage: maximumRaw > 0 ? (totalRaw / maximumRaw) * 100 : 0,
    correct: sections.reduce((sum, section) => sum + section.correct, 0),
    incorrect: sections.reduce((sum, section) => sum + section.incorrect, 0),
    unanswered: sections.reduce((sum, section) => sum + section.unanswered, 0),
    attempted: sections.reduce((sum, section) => sum + section.attempted, 0),
    warnings: [...new Set(scored.flatMap((item) => (item.warning ? [item.warning] : [])))],
  };
}

// --- pass / fail and qualification -----------------------------------------------------------------

export interface PassCriteria {
  /** The template's overall percentage, else derived from the exam's pass marks, else 40. */
  readonly overallPercentage: number;
  /** Absolute minimum marks per section position (template `minimum_score`). */
  readonly sectionMinimumScores: ReadonlyMap<number, number>;
  readonly sectionMinimumPercentage: number | null;
}

/** The pass threshold: the template's percentage, else the exam's pass marks, else 40%. */
export function overallThreshold(input: {
  templatePercentage: number | null;
  passMarks: number | null;
  totalMarks: number;
}): number {
  if (input.templatePercentage !== null) return input.templatePercentage;
  if (input.passMarks !== null && input.totalMarks > 0) {
    return roundTo((input.passMarks / input.totalMarks) * 100, 2);
  }
  return 40;
}

export interface PassDecision {
  readonly result: 'PASS' | 'FAIL';
  readonly failedCriteria: readonly string[];
}

/** Every mandatory criterion must hold: overall percentage and each section minimum. */
export function decidePass(score: AttemptScore, criteria: PassCriteria): PassDecision {
  const failed: string[] = [];
  if (score.rawPercentage + 1e-9 < criteria.overallPercentage) failed.push('OVERALL_PERCENTAGE');
  for (const section of score.sections) {
    const minimum = criteria.sectionMinimumScores.get(section.position);
    if (minimum !== undefined && section.rawScore + 1e-9 < minimum) {
      failed.push(`SECTION_MINIMUM_SCORE:${section.position}`);
    }
    if (
      criteria.sectionMinimumPercentage !== null &&
      section.rawPercentage + 1e-9 < criteria.sectionMinimumPercentage
    ) {
      failed.push(`SECTION_MINIMUM_PERCENTAGE:${section.position}`);
    }
  }
  return { result: failed.length === 0 ? 'PASS' : 'FAIL', failedCriteria: failed };
}

export type QualificationStatus = 'PENDING_RANKING' | 'QUALIFIED' | 'NOT_QUALIFIED';
export interface Progression {
  readonly type: 'NONE' | 'RANK' | 'PERCENTILE';
  readonly value: number | null;
}

/**
 * Level qualification. A FAIL never qualifies. NONE: a PASS qualifies. RANK / PERCENTILE need the
 * ranking, so until it exists the status is PENDING_RANKING; with it, rank ≤ value (RANK) or
 * percentile ≥ value (PERCENTILE).
 */
export function decideQualification(
  result: 'PASS' | 'FAIL',
  progression: Progression,
  ranking: { overallRank: number; percentile: number } | null,
): QualificationStatus {
  if (result === 'FAIL') return 'NOT_QUALIFIED';
  if (progression.type === 'NONE' || progression.value === null) return 'QUALIFIED';
  if (!ranking) return 'PENDING_RANKING';
  if (progression.type === 'RANK') {
    return ranking.overallRank <= progression.value ? 'QUALIFIED' : 'NOT_QUALIFIED';
  }
  return ranking.percentile >= progression.value ? 'QUALIFIED' : 'NOT_QUALIFIED';
}

// --- ranking -----------------------------------------------------------------------------------------

export interface RankRow {
  readonly evaluationId: string;
  readonly categoryId: string | null;
  readonly schoolId: string | null;
  readonly score: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly submittedAt: Date;
  /** Section scores in section order. */
  readonly sectionScores: readonly number[];
}

export interface RankResult {
  readonly evaluationId: string;
  readonly overallRank: number;
  readonly overallTotal: number;
  readonly categoryRank: number | null;
  readonly categoryTotal: number | null;
  readonly schoolRank: number | null;
  readonly schoolTotal: number | null;
  readonly percentile: number;
}

type Comparator = (a: RankRow, b: RankRow) => number;

/** Score descending, then the template's tie-breakers in order; 0 means the same rank. */
export function comparatorFor(tieBreakers: readonly string[]): Comparator {
  return (a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    for (const breaker of tieBreakers) {
      let difference = 0;
      if (breaker === 'MORE_CORRECT') difference = b.correct - a.correct;
      else if (breaker === 'FEWER_INCORRECT') difference = a.incorrect - b.incorrect;
      else if (breaker === 'EARLIER_SUBMISSION') {
        difference = a.submittedAt.getTime() - b.submittedAt.getTime();
      } else if (breaker === 'HIGHER_SECTION_SCORE') {
        const length = Math.max(a.sectionScores.length, b.sectionScores.length);
        for (let index = 0; index < length; index += 1) {
          difference = (b.sectionScores[index] ?? 0) - (a.sectionScores[index] ?? 0);
          if (difference !== 0) break;
        }
      }
      if (difference !== 0) return difference;
    }
    return 0;
  };
}

/** Competition ranking (1, 2, 2, 4) of one group; returns the rank of each row by evaluation id. */
export function rankGroup(rows: readonly RankRow[], compare: Comparator): Map<string, number> {
  const sorted = [...rows].sort(compare);
  const ranks = new Map<string, number>();
  let previous: RankRow | undefined;
  let previousRank = 0;
  sorted.forEach((row, index) => {
    const rank = previous && compare(previous, row) === 0 ? previousRank : index + 1;
    ranks.set(row.evaluationId, rank);
    previous = row;
    previousRank = rank;
  });
  return ranks;
}

/**
 * Overall, category and school rank and the percentile of every row, from one pass over the
 * population. Percentile = 100 × (rows with a score ≤ this score) / rows, 2 decimals.
 */
export function rankPopulation(
  rows: readonly RankRow[],
  tieBreakers: readonly string[],
): RankResult[] {
  const compare = comparatorFor(tieBreakers);
  const overall = rankGroup(rows, compare);
  const groups = (key: 'categoryId' | 'schoolId') => {
    const byKey = new Map<string, RankRow[]>();
    for (const row of rows) {
      const value = row[key];
      if (value === null) continue;
      const list = byKey.get(value) ?? [];
      list.push(row);
      byKey.set(value, list);
    }
    const ranks = new Map<string, number>();
    const totals = new Map<string, number>();
    for (const list of byKey.values()) {
      for (const [id, rank] of rankGroup(list, compare)) ranks.set(id, rank);
      for (const row of list) totals.set(row.evaluationId, list.length);
    }
    return { ranks, totals };
  };
  const category = groups('categoryId');
  const school = groups('schoolId');

  // Percentile from a sorted score list: count of scores ≤ s via binary search.
  const scores = rows.map((row) => row.score).sort((a, b) => a - b);
  const countAtMost = (value: number) => {
    let low = 0;
    let high = scores.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((scores[mid] ?? 0) <= value) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return rows.map((row) => ({
    evaluationId: row.evaluationId,
    overallRank: overall.get(row.evaluationId) ?? rows.length,
    overallTotal: rows.length,
    categoryRank: category.ranks.get(row.evaluationId) ?? null,
    categoryTotal: category.totals.get(row.evaluationId) ?? null,
    schoolRank: school.ranks.get(row.evaluationId) ?? null,
    schoolTotal: school.totals.get(row.evaluationId) ?? null,
    percentile: roundTo((countAtMost(row.score) / rows.length) * 100, 2),
  }));
}

/** Next level code: the template's override, else the level with the next sequence. */
export function nextLevelOf(
  override: string | null,
  levels: readonly { code: string; sequence: number }[],
  currentSequence: number,
): string | null {
  if (override) return override;
  const next = levels
    .filter((level) => level.sequence > currentSequence)
    .sort((a, b) => a.sequence - b.sequence)[0];
  return next?.code ?? null;
}
