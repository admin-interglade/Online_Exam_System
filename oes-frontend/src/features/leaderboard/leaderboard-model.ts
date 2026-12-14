import { normalizeApiError } from '@/services/api/api-error';
import {
  LEADERBOARD_SCOPES,
  type LeaderboardOptions,
  type LeaderboardQuery,
  type LeaderboardScope,
  type RankingRule,
  type RuleDirection,
  type RuleField,
  type SnapshotStatus,
} from '@/types/leaderboard';
import { type Tone } from '@/types/ui';

/*
 * Pure helpers of the leaderboard screens. Nothing here ranks, counts or masks: ranks, names,
 * scores and percentages are always the server's. These only shape requests and labels.
 */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

export const SCOPE_LABELS: Record<LeaderboardScope, string> = {
  OVERALL: 'Overall',
  LEVEL: 'Level',
  SCHOOL: 'School',
  CATEGORY: 'Category',
  REGION: 'State/Region',
};

/** The filter a scope ranks within (the server fills it from the student when left empty). */
export const SCOPE_FILTER: Record<LeaderboardScope, keyof FilterValues | null> = {
  OVERALL: null,
  LEVEL: null,
  SCHOOL: 'schoolId',
  CATEGORY: 'categoryId',
  REGION: 'regionId',
};

type FilterValues = Pick<LeaderboardQuery, 'categoryId' | 'schoolId' | 'regionId'>;

export const DEFAULT_QUERY: LeaderboardQuery = {
  examCycleId: null,
  level: null,
  categoryId: null,
  schoolId: null,
  regionId: null,
  scope: 'OVERALL',
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

// --- URL state ---------------------------------------------------------------------------------

const positiveInt = (value: string | null, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
};

/** Reads the query from the URL; unknown or malformed values fall back to the defaults. */
export function queryFromSearch(params: URLSearchParams): LeaderboardQuery {
  const scope = params.get('scope');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  return {
    examCycleId: params.get('examCycleId') || null,
    level: params.get('level') || null,
    categoryId: params.get('categoryId') || null,
    schoolId: params.get('schoolId') || null,
    regionId: params.get('regionId') || null,
    scope: LEADERBOARD_SCOPES.includes(scope as LeaderboardScope)
      ? (scope as LeaderboardScope)
      : 'OVERALL',
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
  };
}

/** The URL form of a query; defaults are left out so links stay short. */
export function searchFromQuery(query: LeaderboardQuery): URLSearchParams {
  const params = new URLSearchParams();
  const values: [string, string | number | null][] = [
    ['examCycleId', query.examCycleId],
    ['level', query.level],
    ['scope', query.scope === 'OVERALL' ? null : query.scope],
    ['categoryId', query.categoryId],
    ['schoolId', query.schoolId],
    ['regionId', query.regionId],
    ['page', query.page === 1 ? null : query.page],
    ['pageSize', query.pageSize === DEFAULT_PAGE_SIZE ? null : query.pageSize],
  ];
  for (const [key, value] of values) if (value !== null) params.set(key, String(value));
  return params;
}

/**
 * Applies a filter change. Any change goes back to page 1; a new exam cycle or level clears the
 * category, school and region, which belong to one published leaderboard.
 */
export function withFilters(
  query: LeaderboardQuery,
  patch: Partial<Omit<LeaderboardQuery, 'page'>>,
): LeaderboardQuery {
  const leaderboardChanged =
    ('examCycleId' in patch && patch.examCycleId !== query.examCycleId) ||
    ('level' in patch && patch.level !== query.level);
  return {
    ...query,
    ...(leaderboardChanged ? { categoryId: null, schoolId: null, regionId: null } : {}),
    ...patch,
    page: 1,
  };
}

/** Levels published for a cycle, in the order the server lists them. */
export function levelsOf(options: LeaderboardOptions | undefined, examCycleId: string | null) {
  const seen = new Set<string>();
  return (options?.leaderboards ?? [])
    .filter((item) => item.examCycleId === examCycleId && !seen.has(item.level))
    .map((item) => {
      seen.add(item.level);
      return { value: item.level, label: item.levelName };
    });
}

export function cyclesOf(options: LeaderboardOptions | undefined) {
  return [...new Set((options?.leaderboards ?? []).map((item) => item.examCycleId))].map(
    (cycle) => ({ value: cycle, label: cycle }),
  );
}

// --- states ------------------------------------------------------------------------------------

export type LeaderboardProblem = 'unpublished' | 'invalid-filter' | 'network' | 'error';

/** Which screen state an error leads to. */
export function problemOf(error: unknown): { kind: LeaderboardProblem; message: string } {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'LEADERBOARD_NOT_PUBLISHED') {
    return { kind: 'unpublished', message: 'Leaderboard is not available yet.' };
  }
  if (apiError.code === 'LEADERBOARD_FILTER_INVALID' || apiError.code === 'VALIDATION_FAILED') {
    const detail = apiError.fieldErrors[0]?.issue;
    return { kind: 'invalid-filter', message: detail ?? apiError.userMessage };
  }
  if (apiError.kind === 'network' || apiError.kind === 'timeout') {
    return { kind: 'network', message: apiError.userMessage };
  }
  return { kind: 'error', message: apiError.userMessage };
}

// --- formatting --------------------------------------------------------------------------------

const decimals = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatScore = (value: number) => decimals.format(value);
export const formatPercentage = (value: number) => `${percent.format(value)}%`;
export const formatCount = (value: number) => new Intl.NumberFormat().format(value);

export function formatDateTime(value: string | null): string {
  if (!value) return 'Not yet';
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// --- admin -------------------------------------------------------------------------------------

export const RULE_FIELD_LABELS: Record<RuleField, string> = {
  TOTAL_SCORE: 'Total score',
  PERCENTAGE: 'Percentage',
  SECTION_SCORE: 'Section score',
  TIME_TAKEN: 'Time taken',
  SUBMISSION_TIME: 'Submission time',
};

export const DIRECTION_LABELS: Record<RuleDirection, string> = {
  DESC: 'Higher first (DESC)',
  ASC: 'Lower / earlier first (ASC)',
};

/** The usual direction of each field, offered when a rule is added or its field changes. */
export const DEFAULT_DIRECTION: Record<RuleField, RuleDirection> = {
  TOTAL_SCORE: 'DESC',
  PERCENTAGE: 'DESC',
  SECTION_SCORE: 'DESC',
  TIME_TAKEN: 'ASC',
  SUBMISSION_TIME: 'ASC',
};

export const MAX_RULES = 8;

/** A rule being edited: numbers stay text until they are checked. */
export interface RuleDraft {
  readonly key: string;
  readonly field: RuleField;
  readonly direction: RuleDirection;
  readonly priority: string;
  readonly sectionPosition: string;
}

export type RuleDraftErrors = Partial<Record<'priority' | 'field' | 'sectionPosition', string>>;

/**
 * Form checks before saving (usability only; the server validates again): whole-number
 * priorities from 1, each used once; each field once (a section once); a section for
 * SECTION_SCORE; and a score field somewhere.
 */
export function validateRuleDrafts(drafts: readonly RuleDraft[]): {
  rows: RuleDraftErrors[];
  form: string | null;
} {
  const priorities = new Map<string, number>();
  const fields = new Map<string, number>();
  for (const draft of drafts) {
    priorities.set(draft.priority.trim(), (priorities.get(draft.priority.trim()) ?? 0) + 1);
    const key = draft.field === 'SECTION_SCORE' ? `S:${draft.sectionPosition.trim()}` : draft.field;
    fields.set(key, (fields.get(key) ?? 0) + 1);
  }
  const rows = drafts.map((draft) => {
    const errors: RuleDraftErrors = {};
    const priority = Number(draft.priority);
    if (!Number.isInteger(priority) || priority < 1 || priority > MAX_RULES) {
      errors.priority = `Enter a whole number from 1 to ${String(MAX_RULES)}.`;
    } else if ((priorities.get(draft.priority.trim()) ?? 0) > 1) {
      errors.priority = 'Each rule needs a different priority.';
    }
    if (draft.field === 'SECTION_SCORE') {
      const position = Number(draft.sectionPosition);
      if (!Number.isInteger(position) || position < 1 || position > 50) {
        errors.sectionPosition = 'Enter the section number (1 for the first section).';
      }
    }
    const key = draft.field === 'SECTION_SCORE' ? `S:${draft.sectionPosition.trim()}` : draft.field;
    if ((fields.get(key) ?? 0) > 1) errors.field = 'This rule is already set.';
    return errors;
  });
  let form: string | null = null;
  if (drafts.length === 0) form = 'Add at least one rule.';
  else if (drafts.length > MAX_RULES) form = `Use at most ${String(MAX_RULES)} rules.`;
  else if (!drafts.some((draft) => draft.field === 'TOTAL_SCORE' || draft.field === 'PERCENTAGE')) {
    form = 'Include Total score or Percentage, so the ranking is about performance.';
  }
  return { rows, form };
}

export function draftsFromRules(rules: readonly RankingRule[]): RuleDraft[] {
  return rules.map((rule, index) => ({
    key: `rule-${String(index)}-${rule.field}`,
    field: rule.field,
    direction: rule.direction,
    priority: String(rule.priority),
    sectionPosition: rule.sectionPosition === null ? '' : String(rule.sectionPosition),
  }));
}

export function rulesFromDrafts(drafts: readonly RuleDraft[]): RankingRule[] {
  return drafts
    .map((draft) => ({
      field: draft.field,
      direction: draft.direction,
      priority: Number(draft.priority),
      sectionPosition: draft.field === 'SECTION_SCORE' ? Number(draft.sectionPosition) : null,
    }))
    .sort((a, b) => a.priority - b.priority);
}

export const SNAPSHOT_META: Record<SnapshotStatus, { label: string; tone: Tone }> = {
  CALCULATING: { label: 'Calculating', tone: 'info' },
  COMPLETED: { label: 'Calculated, not published', tone: 'warning' },
  FAILED: { label: 'Failed', tone: 'error' },
  PUBLISHED: { label: 'Published', tone: 'success' },
  SUPERSEDED: { label: 'Replaced', tone: 'neutral' },
};
