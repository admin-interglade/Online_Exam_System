import { z } from 'zod';

/**
 * Pure leaderboard rules (docs/leaderboard-api.md): rule validation, the deterministic ranking,
 * percentiles and name masking. No I/O here, so every rule is unit-tested on its own.
 */

// --- rules -------------------------------------------------------------------------------------

export const RULE_FIELDS = [
  'TOTAL_SCORE',
  'PERCENTAGE',
  'SECTION_SCORE',
  'TIME_TAKEN',
  'SUBMISSION_TIME',
] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

export const RULE_DIRECTIONS = ['ASC', 'DESC'] as const;
export type RuleDirection = (typeof RULE_DIRECTIONS)[number];

export const MAX_RULES = 8;

export const rankingRuleSchema = z
  .object({
    field: z.enum(RULE_FIELDS),
    direction: z.enum(RULE_DIRECTIONS),
    priority: z.number().int().min(1).max(MAX_RULES),
    /** Required for SECTION_SCORE: the section's position in the exam (1 = first section). */
    sectionPosition: z.number().int().min(1).max(50).nullable().optional(),
  })
  .strict();
export type RankingRule = z.infer<typeof rankingRuleSchema>;

/** Used while no rule has been saved for a level (rule version 0). */
export const DEFAULT_RULES: readonly RankingRule[] = [
  { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 },
  { field: 'TIME_TAKEN', direction: 'ASC', priority: 2 },
  { field: 'SUBMISSION_TIME', direction: 'ASC', priority: 3 },
];

const SCORE_FIELDS: ReadonlySet<RuleField> = new Set(['TOTAL_SCORE', 'PERCENTAGE']);

/**
 * Problems with a rule set, as `{ field, issue }` details (empty = valid): priorities must be
 * unique, a field (or a section) may appear once, SECTION_SCORE needs its section, and at least
 * one score field must be present, so a ranking is always primarily about performance.
 */
export function ruleIssues(rules: readonly RankingRule[]): { field: string; issue: string }[] {
  const issues: { field: string; issue: string }[] = [];
  if (rules.length === 0) issues.push({ field: 'rules', issue: 'Add at least one rule.' });
  if (rules.length > MAX_RULES) {
    issues.push({ field: 'rules', issue: `At most ${String(MAX_RULES)} rules are allowed.` });
  }
  const priorities = new Set<number>();
  const fields = new Set<string>();
  rules.forEach((rule, index) => {
    const at = `rules.${String(index)}`;
    if (priorities.has(rule.priority)) {
      issues.push({ field: `${at}.priority`, issue: 'Each rule needs a different priority.' });
    }
    priorities.add(rule.priority);
    const position = rule.sectionPosition ?? null;
    if (rule.field === 'SECTION_SCORE' && position === null) {
      issues.push({ field: `${at}.sectionPosition`, issue: 'Choose the section to compare.' });
    }
    if (rule.field !== 'SECTION_SCORE' && position !== null) {
      issues.push({
        field: `${at}.sectionPosition`,
        issue: 'Only SECTION_SCORE takes a section.',
      });
    }
    const key = rule.field === 'SECTION_SCORE' ? `SECTION_SCORE:${String(position)}` : rule.field;
    if (fields.has(key)) issues.push({ field: `${at}.field`, issue: 'This rule is already set.' });
    fields.add(key);
  });
  if (rules.length > 0 && !rules.some((rule) => SCORE_FIELDS.has(rule.field))) {
    issues.push({ field: 'rules', issue: 'Include TOTAL_SCORE or PERCENTAGE.' });
  }
  return issues;
}

/** A rule as stored and served: `sectionPosition` always present (null where it does not apply). */
export type StoredRule = Omit<RankingRule, 'sectionPosition'> & { sectionPosition: number | null };

/** Rules in priority order, `sectionPosition` normalized to null where it does not apply. */
export function normalizeRules(rules: readonly RankingRule[]): StoredRule[] {
  return [...rules]
    .sort((a, b) => a.priority - b.priority)
    .map((rule) => ({
      field: rule.field,
      direction: rule.direction,
      priority: rule.priority,
      sectionPosition: rule.field === 'SECTION_SCORE' ? (rule.sectionPosition ?? null) : null,
    }));
}

/** Reads stored rules back (a broken row falls back to the defaults rather than crash a read). */
export function readStoredRules(value: unknown): StoredRule[] {
  const parsed = z.array(rankingRuleSchema).safeParse(value);
  if (!parsed.success || ruleIssues(parsed.data).length > 0) return normalizeRules(DEFAULT_RULES);
  return normalizeRules(parsed.data);
}

/** The section positions a rule set compares (the only section scores the ranking needs). */
export function sectionPositionsOf(rules: readonly RankingRule[]): number[] {
  return rules.flatMap((rule) =>
    rule.field === 'SECTION_SCORE' && rule.sectionPosition ? [rule.sectionPosition] : [],
  );
}

// --- ranking -----------------------------------------------------------------------------------

export interface RankInput {
  readonly studentId: string;
  readonly score: number;
  readonly percentage: number;
  readonly timeTakenSeconds: number | null;
  /** Epoch milliseconds. */
  readonly submittedAt: number | null;
  readonly sectionScores: ReadonlyMap<number, number>;
  readonly schoolId: string | null;
  readonly categoryId: string | null;
  readonly region: string | null;
}

export interface RankedEntry {
  readonly studentId: string;
  readonly overallRank: number;
  readonly schoolRank: number | null;
  readonly categoryRank: number | null;
  readonly regionRank: number | null;
  readonly percentile: number;
}

function valueOf(input: RankInput, rule: RankingRule): number | null {
  switch (rule.field) {
    case 'TOTAL_SCORE':
      return input.score;
    case 'PERCENTAGE':
      return input.percentage;
    case 'SECTION_SCORE':
      return input.sectionScores.get(rule.sectionPosition ?? 0) ?? null;
    case 'TIME_TAKEN':
      return input.timeTakenSeconds;
    case 'SUBMISSION_TIME':
      return input.submittedAt;
  }
}

/**
 * Orders two inputs by the rules, in priority order. A missing value always sorts after a
 * present one, whatever the direction. When every rule ties, the student id decides, so the
 * order (and therefore every rank) is the same on every run over the same data.
 */
export function compareInputs(a: RankInput, b: RankInput, rules: readonly RankingRule[]): number {
  for (const rule of rules) {
    const left = valueOf(a, rule);
    const right = valueOf(b, rule);
    if (left === right) continue;
    if (left === null) return 1;
    if (right === null) return -1;
    const difference = rule.direction === 'ASC' ? left - right : right - left;
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return a.studentId < b.studentId ? -1 : a.studentId > b.studentId ? 1 : 0;
}

/** Share of the population scoring at or below `score` (LTE_SHARE, as exam rankings use). */
function percentileOf(sortedScores: readonly number[], score: number): number {
  let low = 0;
  let high = sortedScores.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((sortedScores[middle] ?? 0) <= score) low = middle + 1;
    else high = middle;
  }
  return Math.round((10_000 * low) / sortedScores.length) / 100;
}

/**
 * Ranks a population. Ranks are unique (1, 2, 3 …: the final tie-breaker is the student id)
 * and the school, category and region ranks follow the same order within each group. The
 * input order does not matter.
 */
export function rankStudents(
  inputs: readonly RankInput[],
  rules: readonly RankingRule[],
): RankedEntry[] {
  const ordered = [...inputs].sort((a, b) => compareInputs(a, b, rules));
  const sortedScores = inputs.map((input) => input.score).sort((a, b) => a - b);
  const counters = {
    school: new Map<string, number>(),
    category: new Map<string, number>(),
    region: new Map<string, number>(),
  };
  const next = (map: Map<string, number>, key: string | null): number | null => {
    if (key === null) return null;
    const rank = (map.get(key) ?? 0) + 1;
    map.set(key, rank);
    return rank;
  };
  return ordered.map((input, index) => ({
    studentId: input.studentId,
    overallRank: index + 1,
    schoolRank: next(counters.school, input.schoolId),
    categoryRank: next(counters.category, input.categoryId),
    regionRank: next(counters.region, input.region),
    percentile: percentileOf(sortedScores, input.score),
  }));
}

// --- scopes ------------------------------------------------------------------------------------

export const SCOPES = ['OVERALL', 'LEVEL', 'SCHOOL', 'CATEGORY', 'REGION'] as const;
export type Scope = (typeof SCOPES)[number];

/** The pre-calculated rank column a scope reads. LEVEL is the whole cycle-and-level population. */
export const RANK_COLUMN = {
  OVERALL: 'overall_rank',
  LEVEL: 'overall_rank',
  SCHOOL: 'school_rank',
  CATEGORY: 'category_rank',
  REGION: 'region_rank',
} as const satisfies Record<Scope, string>;
export type RankColumn = (typeof RANK_COLUMN)[Scope];

/** The filter a scope cannot do without (its group). */
export const SCOPE_GROUP = {
  OVERALL: null,
  LEVEL: null,
  SCHOOL: 'schoolId',
  CATEGORY: 'categoryId',
  REGION: 'regionId',
} as const satisfies Record<Scope, 'schoolId' | 'categoryId' | 'regionId' | null>;

// --- privacy -----------------------------------------------------------------------------------

export const DISPLAY_NAME_MODES = ['FULL', 'MASKED'] as const;
export type DisplayNameMode = (typeof DISPLAY_NAME_MODES)[number];

/**
 * `Tejas Patil` → `Te*** Pa***`. A one- or two-letter word keeps only its first letter, so no
 * short word is shown whole. Works on characters, not UTF-16 units.
 */
export function maskName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '***';
  return words
    .map((word) => {
      const letters = Array.from(word);
      return `${letters.slice(0, letters.length > 2 ? 2 : 1).join('')}***`;
    })
    .join(' ');
}

export function displayName(name: string, mode: DisplayNameMode): string {
  return mode === 'FULL' ? name.trim() : maskName(name);
}

// --- numbers -----------------------------------------------------------------------------------

/** pg numeric (string) → number with two decimals. */
export function decimal(value: string | number | null): number {
  if (value === null) return 0;
  return Math.round(Number(value) * 100) / 100;
}
