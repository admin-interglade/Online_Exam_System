import {
  DEFAULT_IMPROVEMENT_PLAN_CONFIG,
  improvementConfigIssue,
  type ImprovementPlanConfig,
} from '../system-settings/index.js';

import type {
  ActivityType,
  PracticeScope,
  TestDifficulty,
  TopicPriority,
  TopicStatus,
} from './improvement-plan.tables.js';

/**
 * Pure rules of the personalised improvement plan (docs/improvement-plan-api.md): configuration,
 * classification, plan topics, taxonomy matching, progress, material activity and the headline.
 * No database, no HTTP. Tone rule: supportive, never "failed", "poor" or "weak" in any text the
 * student can read.
 */

// --- configuration (decision 4) --------------------------------------------------------------------

export type StoredImprovementConfig = Partial<ImprovementPlanConfig> & {
  byLevel?: Record<string, Partial<ImprovementPlanConfig>> | undefined;
};

/**
 * The configuration for one exam level: the defaults, then the stored values, then the level's
 * own overrides. A combination that breaks `0 < critical < weak <= 100` or `target >= weak`
 * falls back to the defaults, so a bad stored value never produces a nonsensical plan.
 */
export function resolveImprovementConfig(
  stored: StoredImprovementConfig | null | undefined,
  examLevelId: string | null,
): ImprovementPlanConfig {
  const { byLevel, ...own } = stored ?? {};
  const merged: ImprovementPlanConfig = {
    ...DEFAULT_IMPROVEMENT_PLAN_CONFIG,
    ...stripUndefined(own),
    ...(examLevelId && byLevel?.[examLevelId] ? stripUndefined(byLevel[examLevelId]) : {}),
  };
  return improvementConfigIssue(merged) === null ? merged : DEFAULT_IMPROVEMENT_PLAN_CONFIG;
}

function stripUndefined(value: Partial<ImprovementPlanConfig>): Partial<ImprovementPlanConfig> {
  const result: Partial<ImprovementPlanConfig> = {};
  for (const key of Object.keys(value) as (keyof ImprovementPlanConfig)[]) {
    const item = value[key];
    if (typeof item === 'number') result[key] = item;
  }
  return result;
}

// --- classification (decision 4) -------------------------------------------------------------------

export type Classification = 'STRONG' | 'NEEDS_IMPROVEMENT' | 'PRIORITY';

export interface Thresholds {
  readonly weakThresholdPercentage: number;
  readonly criticalThresholdPercentage: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Marks obtained over total marks as a percentage, clamped to 0..100, two decimals. */
export function percentageOf(marks: number, total: number): number {
  if (!Number.isFinite(marks) || !Number.isFinite(total) || total <= 0) return 0;
  return round2(Math.min(100, Math.max(0, (marks / total) * 100)));
}

/** `>= weak` STRONG; `critical <= p < weak` NEEDS_IMPROVEMENT; `< critical` PRIORITY. */
export function classifyScore(percentage: number, thresholds: Thresholds): Classification {
  if (percentage >= thresholds.weakThresholdPercentage) return 'STRONG';
  if (percentage >= thresholds.criticalThresholdPercentage) return 'NEEDS_IMPROVEMENT';
  return 'PRIORITY';
}

export const priorityOf = (classification: Exclude<Classification, 'STRONG'>): TopicPriority =>
  classification === 'PRIORITY' ? 'HIGH' : 'MEDIUM';

// --- plan topics (decisions 4 and 5) ---------------------------------------------------------------

export interface SectionScore {
  readonly name: string;
  readonly percentage: number;
}
export interface TopicScore {
  readonly sectionName: string;
  readonly topicName: string;
  readonly percentage: number;
}
export interface PlanTopicDraft {
  /** Stable key (`section|topic`, normalized): the idempotency key of the topic row. */
  readonly key: string;
  readonly sectionName: string;
  readonly topicName: string;
  readonly isSectionLevel: boolean;
  readonly previousScore: number;
  readonly classification: Exclude<Classification, 'STRONG'>;
  readonly priority: TopicPriority;
}
export interface Strength {
  readonly sectionName: string;
  readonly scorePercentage: number;
}

export const normalizeName = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
export const topicKeyOf = (sectionName: string, topicName: string | null) =>
  `${normalizeName(sectionName)}|${topicName === null ? '' : normalizeName(topicName)}`;

function byUrgency(a: PlanTopicDraft, b: PlanTopicDraft): number {
  if (a.priority !== b.priority) return a.priority === 'HIGH' ? -1 : 1;
  if (a.previousScore !== b.previousScore) return a.previousScore - b.previousScore;
  return a.key.localeCompare(b.key);
}

/**
 * Every section that is not STRONG is a plan topic: through its topics that are not STRONG when
 * the answers carry topics, else by itself (`isSectionLevel`). A STRONG section is a strength,
 * but a topic inside it that is not STRONG is still a plan topic. A student who did not qualify
 * always gets something to work on: when every section is STRONG, the lowest one is taken as
 * "needs improvement".
 */
export function buildPlanTopics(
  sections: readonly SectionScore[],
  topics: readonly TopicScore[],
  thresholds: Thresholds,
): { strengths: Strength[]; topics: PlanTopicDraft[] } {
  const strengths: Strength[] = [];
  const drafts = new Map<string, PlanTopicDraft>();
  const add = (draft: PlanTopicDraft) => {
    if (!drafts.has(draft.key)) drafts.set(draft.key, draft);
  };
  const sectionDraft = (section: SectionScore, classification: Classification) => {
    const kind = classification === 'STRONG' ? 'NEEDS_IMPROVEMENT' : classification;
    return {
      key: topicKeyOf(section.name, null),
      sectionName: section.name,
      topicName: section.name,
      isSectionLevel: true,
      previousScore: section.percentage,
      classification: kind,
      priority: priorityOf(kind),
    } satisfies PlanTopicDraft;
  };

  for (const section of sections) {
    const own = classifyScore(section.percentage, thresholds);
    const inside = topics.filter(
      (topic) => normalizeName(topic.sectionName) === normalizeName(section.name),
    );
    const weakInside: PlanTopicDraft[] = [];
    for (const topic of inside) {
      const classification = classifyScore(topic.percentage, thresholds);
      if (classification === 'STRONG') continue;
      weakInside.push({
        key: topicKeyOf(section.name, topic.topicName),
        sectionName: section.name,
        topicName: topic.topicName,
        isSectionLevel: false,
        previousScore: topic.percentage,
        classification,
        priority: priorityOf(classification),
      });
    }
    if (own === 'STRONG') {
      strengths.push({ sectionName: section.name, scorePercentage: section.percentage });
    } else if (weakInside.length === 0) {
      add(sectionDraft(section, own));
    }
    for (const draft of weakInside) add(draft);
  }

  if (drafts.size === 0 && sections.length > 0) {
    const lowest = [...sections].sort(
      (a, b) => a.percentage - b.percentage || a.name.localeCompare(b.name),
    )[0];
    if (lowest) {
      add(sectionDraft(lowest, 'NEEDS_IMPROVEMENT'));
      const index = strengths.findIndex((item) => item.sectionName === lowest.name);
      if (index >= 0) strengths.splice(index, 1);
    }
  }
  return {
    strengths: strengths.sort((a, b) => b.scorePercentage - a.scorePercentage),
    topics: [...drafts.values()].sort(byUrgency),
  };
}

// --- taxonomy matching (decision 5) ----------------------------------------------------------------

export interface Taxonomy {
  readonly sections: readonly { id: string; name: string }[];
  readonly topics: readonly { id: string; sectionId: string; name: string }[];
}
export interface TaxonomyMatch {
  readonly sectionId: string | null;
  readonly topicId: string | null;
  /** The unit the plan topic stands for (a topic, or a section) was found in the library. */
  readonly mapped: boolean;
}

/**
 * Matches a result's names to the library by case-insensitive trimmed name; nothing is guessed.
 * A topic name matches inside its section, or across the organization only when exactly one
 * topic has that name.
 */
export function matchTaxonomy(draft: PlanTopicDraft, taxonomy: Taxonomy): TaxonomyMatch {
  const section = taxonomy.sections.find(
    (item) => normalizeName(item.name) === normalizeName(draft.sectionName),
  );
  if (draft.isSectionLevel) {
    return { sectionId: section?.id ?? null, topicId: null, mapped: section !== undefined };
  }
  const name = normalizeName(draft.topicName);
  const named = taxonomy.topics.filter((item) => normalizeName(item.name) === name);
  const inside = section ? named.filter((item) => item.sectionId === section.id) : [];
  const topic = inside[0] ?? (section === undefined && named.length === 1 ? named[0] : undefined);
  return {
    sectionId: section?.id ?? topic?.sectionId ?? null,
    topicId: topic?.id ?? null,
    mapped: topic !== undefined,
  };
}

// --- why there is no plan (decision 1) ---------------------------------------------------------------

export type UnavailableReason = 'QUALIFIED' | 'NO_RESULT' | 'NOT_PUBLISHED' | 'NOT_LEVEL_1';

export interface AttemptSummary {
  readonly levelSequence: number;
  readonly resultStatus: string | null;
  readonly qualificationStatus: string | null;
}

/** The student's finished attempts, newest first, reduced to why they have no plan. */
export function unavailableReason(attempts: readonly AttemptSummary[]): UnavailableReason {
  if (attempts.length === 0) return 'NO_RESULT';
  const latest = attempts.find((attempt) => attempt.levelSequence === 1);
  if (!latest) return 'NOT_LEVEL_1';
  if (latest.resultStatus !== 'PUBLISHED') return 'NOT_PUBLISHED';
  if (latest.qualificationStatus === 'QUALIFIED') return 'QUALIFIED';
  if (latest.qualificationStatus === 'NOT_QUALIFIED') return 'NO_RESULT';
  return 'NOT_PUBLISHED';
}

// --- re-ranking at refresh (decision 11) -----------------------------------------------------------

export function reRankTopic(
  topic: { priority: TopicPriority; status: TopicStatus },
  bestPractice: number | null,
  config: Pick<ImprovementPlanConfig, 'weakThresholdPercentage' | 'targetScorePercentage'>,
): { priority: TopicPriority; status: TopicStatus } {
  if (topic.status === 'ACHIEVED' || bestPractice === null) return topic;
  if (bestPractice >= config.targetScorePercentage) {
    return { priority: topic.priority, status: 'ACHIEVED' };
  }
  if (topic.priority === 'HIGH' && bestPractice >= config.weakThresholdPercentage) {
    return { priority: 'MEDIUM', status: 'IN_PROGRESS' };
  }
  return topic;
}

// --- progress (decision 9) -------------------------------------------------------------------------

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface TopicProgressInput {
  readonly previousScore: number;
  readonly targetScore: number;
  /** Best percentage over the topic's completed practice tests, or null. */
  readonly bestPractice: number | null;
  readonly hasTests: boolean;
  readonly materialsTotal: number;
  readonly materialsCompleted: number;
  readonly achieved?: boolean;
}

/**
 * clamp((best - previous) / (target - previous)) blended 70/30 with the share of completed
 * materials; only materials when the topic has no tests (and only practice when it has no
 * materials); 0 when it has neither. An achieved topic is 100.
 */
export function topicProgress(input: TopicProgressInput): number {
  if (input.achieved) return 100;
  const span = input.targetScore - input.previousScore;
  const practice = !input.hasTests
    ? null
    : input.bestPractice === null
      ? 0
      : span <= 0
        ? input.bestPractice >= input.targetScore
          ? 1
          : 0
        : clamp((input.bestPractice - input.previousScore) / span, 0, 1);
  const materials =
    input.materialsTotal > 0 ? clamp(input.materialsCompleted / input.materialsTotal, 0, 1) : null;
  if (practice === null && materials === null) return 0;
  if (practice === null) return Math.round((materials ?? 0) * 100);
  if (materials === null) return Math.round(practice * 100);
  return Math.round((0.7 * practice + 0.3 * materials) * 100);
}

export const shareOf = (done: number, total: number) =>
  total <= 0 ? 0 : Math.round(clamp(done / total, 0, 1) * 100);

export interface OverallInput {
  readonly materials: { completed: number; total: number };
  readonly practice: { completed: number; total: number };
  readonly topicProgress: readonly number[];
}
export interface OverallProgress {
  materials: number;
  practice: number;
  topicImprovement: number;
  overall: number;
}

/**
 * The mean of materials progress, practice progress and topic improvement (the mean of the topic
 * progress values). A component with nothing to measure (no materials, no tests, no topics) is
 * left out of the mean, so a plan without, say, any published materials can still reach 100.
 */
export function overallProgress(input: OverallInput): OverallProgress {
  const materials = shareOf(input.materials.completed, input.materials.total);
  const practice = shareOf(input.practice.completed, input.practice.total);
  const topicImprovement =
    input.topicProgress.length === 0
      ? 0
      : Math.round(
          input.topicProgress.reduce((sum, value) => sum + value, 0) / input.topicProgress.length,
        );
  const parts: number[] = [];
  if (input.materials.total > 0) parts.push(materials);
  if (input.practice.total > 0) parts.push(practice);
  if (input.topicProgress.length > 0) parts.push(topicImprovement);
  const overall =
    parts.length === 0
      ? 0
      : Math.round(parts.reduce((sum, value) => sum + value, 0) / parts.length);
  return { materials, practice, topicImprovement, overall };
}

export interface PracticeSummary {
  testsCompleted: number;
  latestScore: number | null;
  bestScore: number | null;
  averageScore: number | null;
  improvement: number | null;
}

/**
 * Percentages over the plan's completed (evaluated) practice attempts, oldest first. `improvement`
 * is the latest percentage minus the first recorded one (points); null with fewer than 2 tests.
 */
export function summarizePractice(percentagesOldestFirst: readonly number[]): PracticeSummary {
  const count = percentagesOldestFirst.length;
  if (count === 0) {
    return {
      testsCompleted: 0,
      latestScore: null,
      bestScore: null,
      averageScore: null,
      improvement: null,
    };
  }
  const first = percentagesOldestFirst[0] ?? 0;
  const latest = percentagesOldestFirst[count - 1] ?? 0;
  return {
    testsCompleted: count,
    latestScore: round2(latest),
    bestScore: round2(Math.max(...percentagesOldestFirst)),
    averageScore: round2(percentagesOldestFirst.reduce((sum, value) => sum + value, 0) / count),
    improvement: count < 2 ? null : round2(latest - first),
  };
}

/** Whether a refresh is due: enough new evaluated practice attempts since the last one. */
export const autoRefreshDue = (newAttempts: number, refreshAfterPracticeTests: number) =>
  newAttempts >= refreshAfterPracticeTests;

/** Whether anything changed that a refresh could act on (a no-op refresh changes nothing). */
export const hasNewActivity = (
  now: { progressCount: number; completedMaterials: number },
  atLastRefresh: { progressCount: number; completedMaterials: number },
) =>
  now.progressCount !== atLastRefresh.progressCount ||
  now.completedMaterials !== atLastRefresh.completedMaterials;

export const MILESTONES = [50, 100] as const;
/** The highest milestone newly crossed, or null. */
export function crossedMilestone(overall: number, alreadyNotified: number): 50 | 100 | null {
  for (const milestone of [100, 50] as const) {
    if (overall >= milestone && alreadyNotified < milestone) return milestone;
  }
  return null;
}

// --- material activity (decision 10) -------------------------------------------------------------

export interface ActivityState {
  readonly type: ActivityType;
  readonly progress: number;
  readonly openedAt: Date | null;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
}
export interface ActivityRequest {
  readonly activityType: ActivityType;
  readonly progressPercentage?: number | undefined;
}
export type ActivityDecision =
  | { readonly ok: true; readonly changed: boolean; readonly next: ActivityState }
  | { readonly ok: false; readonly message: string };

const ACTIVITY_RANK: Readonly<Record<ActivityType, number>> = {
  OPENED: 1,
  STARTED: 2,
  PROGRESS: 3,
  COMPLETED: 4,
};
/** A video counts as watched from this progress. */
export const VIDEO_COMPLETE_PERCENTAGE = 90;
const READ_TYPES: ReadonlySet<string> = new Set(['ARTICLE', 'PDF', 'WORKSHEET']);

/**
 * What the server accepts as the student's activity on a recommended material. `OPENED` is always
 * accepted; progress never decreases; `COMPLETED` needs an earlier OPENED/STARTED seen by the
 * server and the minimum engagement of the type (reading time for articles, PDFs and worksheets;
 * 90 % for a video; reading time after the click for a video link, which cannot report progress).
 * Repeating COMPLETED changes nothing.
 */
export function evaluateActivity(
  current: ActivityState | null,
  request: ActivityRequest,
  material: { readonly type: string },
  now: Date,
  minimumReadSeconds: number,
): ActivityDecision {
  if (current?.type === 'COMPLETED') return { ok: true, changed: false, next: current };

  const requested = request.progressPercentage;
  const opened = current?.openedAt ?? now;
  const progress = Math.max(current?.progress ?? 0, requested ?? 0);
  const rank = Math.max(
    current ? ACTIVITY_RANK[current.type] : 0,
    ACTIVITY_RANK[request.activityType],
  );
  const typeOf = (value: number): ActivityType =>
    (Object.keys(ACTIVITY_RANK) as ActivityType[]).find((key) => ACTIVITY_RANK[key] === value) ??
    'OPENED';

  switch (request.activityType) {
    case 'OPENED': {
      if (current) return { ok: true, changed: false, next: current };
      return {
        ok: true,
        changed: true,
        next: { type: 'OPENED', progress: 0, openedAt: now, startedAt: null, completedAt: null },
      };
    }
    case 'STARTED':
    case 'PROGRESS': {
      if (material.type === 'VIDEO_LINK') {
        return {
          ok: false,
          message: 'Progress cannot be tracked for a video link. Mark it done when you finish.',
        };
      }
      if (request.activityType === 'PROGRESS' && requested === undefined) {
        return { ok: false, message: 'Tell us how far you got (progressPercentage).' };
      }
      const next: ActivityState = {
        type: typeOf(rank),
        progress,
        openedAt: opened,
        startedAt: current?.startedAt ?? now,
        completedAt: null,
      };
      const changed =
        !current ||
        next.type !== current.type ||
        next.progress !== current.progress ||
        current.startedAt === null;
      return { ok: true, changed, next };
    }
    case 'COMPLETED': {
      if (!current?.openedAt && !current?.startedAt) {
        return { ok: false, message: 'Open the material before marking it done.' };
      }
      const since = current.openedAt ?? current.startedAt ?? now;
      if (material.type === 'VIDEO') {
        if (progress < VIDEO_COMPLETE_PERCENTAGE) {
          return {
            ok: false,
            message: `Keep watching: it counts as done once you have watched ${String(VIDEO_COMPLETE_PERCENTAGE)}% of it.`,
          };
        }
      } else if (
        (READ_TYPES.has(material.type) || material.type === 'VIDEO_LINK') &&
        now.getTime() - since.getTime() < minimumReadSeconds * 1000
      ) {
        return {
          ok: false,
          message: 'Spend a little more time with this material, then mark it done.',
        };
      }
      return {
        ok: true,
        changed: true,
        next: {
          type: 'COMPLETED',
          progress: 100,
          openedAt: current.openedAt ?? since,
          startedAt: current.startedAt,
          completedAt: now,
        },
      };
    }
  }
}

export type MaterialState = 'NOT_STARTED' | 'STARTED' | 'COMPLETED';

export function materialState(activity: { type: ActivityType } | null | undefined): {
  state: MaterialState;
  viewed: boolean;
  completed: boolean;
} {
  if (!activity) return { state: 'NOT_STARTED', viewed: false, completed: false };
  if (activity.type === 'COMPLETED') return { state: 'COMPLETED', viewed: true, completed: true };
  return {
    state: activity.type === 'STARTED' || activity.type === 'PROGRESS' ? 'STARTED' : 'NOT_STARTED',
    viewed: true,
    completed: false,
  };
}

// --- practice tests (decision 7) -----------------------------------------------------------------

export const MAX_PRACTICE_QUESTIONS = 10;

export interface PoolCounts {
  readonly total: number;
  readonly EASY: number;
  readonly MEDIUM: number;
  readonly HARD: number;
}
export interface PoolChoice {
  readonly scope: PracticeScope;
  /** The question difficulty the pool is narrowed to, or null for any. */
  readonly difficultyFilter: TestDifficulty | null;
  readonly available: number;
}

/**
 * Picks the pool of a plan practice test: the topic's own questions of the wanted difficulty,
 * then of any difficulty; then the same for the whole section, then the whole category. A pool
 * needs at least `minimumQuestions` questions. `scopes` lists the scopes that exist for the topic
 * (a section-level plan topic has no TOPIC scope).
 */
export function choosePool(
  counts: Partial<Record<PracticeScope, PoolCounts>>,
  difficulty: TestDifficulty,
  minimumQuestions: number,
  scopes: readonly PracticeScope[],
): PoolChoice | null {
  for (const scope of scopes) {
    const pool = counts[scope];
    if (!pool) continue;
    if (pool[difficulty] >= minimumQuestions) {
      return { scope, difficultyFilter: difficulty, available: pool[difficulty] };
    }
    if (pool.total >= minimumQuestions)
      return { scope, difficultyFilter: null, available: pool.total };
  }
  return null;
}

export const questionCountFor = (available: number) => Math.min(MAX_PRACTICE_QUESTIONS, available);

export const durationMinutesFor = (questionCount: number, secondsPerQuestion: number) =>
  Math.max(1, Math.ceil((questionCount * secondsPerQuestion) / 60));

const DIFFICULTY_LABEL: Readonly<Record<TestDifficulty, string>> = {
  EASY: 'basics',
  MEDIUM: 'building up',
  HARD: 'challenge',
};

export function practiceTitle(input: {
  topicName: string;
  sectionName: string;
  difficulty: TestDifficulty;
  scope: PracticeScope;
  primaryScope: PracticeScope;
}): string {
  const label = DIFFICULTY_LABEL[input.difficulty];
  if (input.scope === input.primaryScope) return `${input.topicName} practice: ${label}`;
  return input.scope === 'SECTION'
    ? `${input.sectionName} practice: ${label} (whole section)`
    : `Mixed practice: ${label} (all topics)`;
}

export const nextDifficulty = (difficulty: TestDifficulty): TestDifficulty | null =>
  difficulty === 'EASY' ? 'MEDIUM' : difficulty === 'MEDIUM' ? 'HARD' : null;

// --- headline (the server's catalogue of encouraging sentences) -----------------------------------

const HEADLINES = {
  start: 'Your plan is ready. A few focused steps will help you grow, one topic at a time.',
  early: "You're off to a good start. Keep building your confidence, one step at a time.",
  middle: "Great progress! You're getting stronger in your focus topics.",
  late: "You're so close! A little more practice will round out your plan.",
} as const;

export function headlineFor(overallProgressValue: number): string {
  if (overallProgressValue <= 0) return HEADLINES.start;
  if (overallProgressValue < 40) return HEADLINES.early;
  if (overallProgressValue < 80) return HEADLINES.middle;
  return HEADLINES.late;
}

export const NOTIFICATION_TITLE = 'Your improvement plan is ready!';
export const NOTIFICATION_MESSAGE =
  "Your improvement plan is ready! We've identified a few topics where focused practice can help you improve. Start with your recommended materials and keep building your confidence.";
export const NOTIFICATION_LINK = '/app/student/improvement-plan';

export const MILESTONE_MESSAGES: Readonly<Record<50 | 100, { title: string; message: string }>> = {
  50: {
    title: "You're halfway there!",
    message: "You've completed half of your improvement plan. Keep up the great work!",
  },
  100: {
    title: 'You completed your improvement plan!',
    message:
      'Well done! You finished every step of your plan. Look at your progress and get ready for your next attempt.',
  },
};
