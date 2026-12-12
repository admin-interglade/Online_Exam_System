/**
 * Exam template rules (ADR 0020, docs/exam-templates-api.md). Pure functions: no database, no
 * HTTP. The service feeds them the saved configuration and the question bank counts.
 */

export const TEMPLATE_TYPES = ['PRACTICE', 'ACTUAL'] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export const NAVIGATION_MODES = ['FREE', 'LOCKED_SEQUENTIAL'] as const;
export type NavigationMode = (typeof NAVIGATION_MODES)[number];

/** Lifecycle of a template VERSION. Unrelated to an exam's own status. */
export const VERSION_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const PROGRESSION_TYPES = ['NONE', 'RANK', 'PERCENTILE'] as const;
export type ProgressionType = (typeof PROGRESSION_TYPES)[number];

export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const TEMPLATE_LIMITS = {
  name: 200,
  sectionName: 100,
  maxSections: 30,
  maxQuestionsPerSection: 200,
  maxTopicsPerSection: 20,
  topicName: 100,
  maxDurationMinutes: 1440,
  maxMarksPerQuestion: 1000,
  maxRank: 1_000_000,
} as const;

/** The required starting point of a Level 1 template (the level with sequence 1). */
export const LEVEL_1_DEFAULT = { levelSequence: 1, sectionCount: 7, questionsPerSection: 5 };

export interface DifficultyMix {
  readonly easy: number;
  readonly medium: number;
  readonly hard: number;
}

export interface SectionConfig {
  readonly name: string;
  readonly questionCount: number;
  readonly topics: readonly string[];
  readonly difficultyMix: DifficultyMix | null;
  readonly marksPerQuestion: number;
  readonly durationMinutes: number | null;
  readonly minimumScore: number | null;
}

export interface TemplateConfig {
  readonly templateType: TemplateType;
  readonly durationMinutes: number;
  readonly negativeMarking: {
    readonly enabled: boolean;
    readonly marksPerWrongAnswer: number | null;
  };
  readonly passing: { readonly overallPercentage: number | null };
  readonly progression: { readonly type: ProgressionType; readonly value: number | null };
  readonly sections: readonly SectionConfig[];
}

export interface Issue {
  /** Request field path (`sections.0.difficultyMix`), or null when no single field is at fault. */
  readonly field: string | null;
  readonly message: string;
}

/** Marks are stored with two decimals; this keeps sums free of float noise. */
const round2 = (value: number) => Math.round(value * 100) / 100;

export const sectionTotalMarks = (section: SectionConfig) =>
  round2(section.questionCount * section.marksPerQuestion);

export function templateTotals(sections: readonly SectionConfig[]) {
  return {
    totalQuestions: sections.reduce((sum, section) => sum + section.questionCount, 0),
    totalMarks: round2(sections.reduce((sum, section) => sum + sectionTotalMarks(section), 0)),
  };
}

/** Topics are compared ignoring case and surrounding spaces. */
export const topicKey = (topic: string) => topic.trim().toLowerCase();

/**
 * Rules a configuration must meet to be SAVED. They only compare fields of the request with
 * each other, so a draft can never hold a contradictory configuration.
 */
export function configurationIssues(config: TemplateConfig): Issue[] {
  const issues: Issue[] = [];
  config.sections.forEach((section, index) => {
    const at = `sections.${String(index)}`;
    const mix = section.difficultyMix;
    if (mix !== null && mix.easy + mix.medium + mix.hard !== section.questionCount) {
      issues.push({
        field: `${at}.difficultyMix`,
        message: `Easy, medium and hard must add up to the section's ${String(section.questionCount)} questions (they add up to ${String(mix.easy + mix.medium + mix.hard)}).`,
      });
    }
    if (section.durationMinutes !== null && section.durationMinutes > config.durationMinutes) {
      issues.push({
        field: `${at}.durationMinutes`,
        message: 'A section cannot be longer than the whole exam.',
      });
    }
    if (section.minimumScore !== null && section.minimumScore > sectionTotalMarks(section)) {
      issues.push({
        field: `${at}.minimumScore`,
        message: `The minimum score cannot be higher than the section's ${String(sectionTotalMarks(section))} marks.`,
      });
    }
    const seen = new Set<string>();
    for (const topic of section.topics) {
      if (seen.has(topicKey(topic))) {
        issues.push({ field: `${at}.topics`, message: `The topic "${topic}" is listed twice.` });
        break;
      }
      seen.add(topicKey(topic));
    }
  });

  const { enabled, marksPerWrongAnswer } = config.negativeMarking;
  if (enabled && marksPerWrongAnswer === null) {
    issues.push({
      field: 'negativeMarking.marksPerWrongAnswer',
      message: 'Enter the marks deducted for each wrong answer.',
    });
  }
  if (!enabled && marksPerWrongAnswer !== null) {
    issues.push({
      field: 'negativeMarking.marksPerWrongAnswer',
      message: 'Turn negative marking on to set a penalty.',
    });
  }

  const { type, value } = config.progression;
  if (type === 'NONE' && value !== null) {
    issues.push({ field: 'progression.value', message: 'Choose rank or percentile first.' });
  }
  if (type === 'RANK' && (value === null || !Number.isInteger(value) || value < 1)) {
    issues.push({
      field: 'progression.value',
      message: 'Enter the qualifying rank as a whole number of 1 or more.',
    });
  }
  if (type === 'RANK' && value !== null && value > TEMPLATE_LIMITS.maxRank) {
    issues.push({ field: 'progression.value', message: 'The qualifying rank is too large.' });
  }
  if (type === 'PERCENTILE' && (value === null || value <= 0 || value > 100)) {
    issues.push({
      field: 'progression.value',
      message: 'Enter the qualifying percentile, above 0 and up to 100.',
    });
  }
  return issues;
}

/**
 * Extra rules a version must meet to be PUBLISHED (on top of `configurationIssues`).
 * An actual exam needs a way to decide who passed; a practice exam does not.
 */
export function publicationIssues(config: TemplateConfig): Issue[] {
  const hasCutoff = config.sections.some((section) => section.minimumScore !== null);
  if (config.templateType === 'ACTUAL' && config.passing.overallPercentage === null && !hasCutoff) {
    return [
      {
        field: 'passing.overallPercentage',
        message:
          'An actual exam needs passing criteria: set the overall passing percentage, a section minimum score, or both.',
      },
    ];
  }
  return [];
}

/** Approved, active questions of one topic and difficulty that the template may use. */
export interface QuestionPool {
  /** `null`: questions without a topic. */
  readonly topic: string | null;
  readonly difficulty: Difficulty;
  readonly count: number;
}

export interface Shortfall {
  /** `null`: the section has no difficulty mix, so any difficulty counts. */
  readonly difficulty: Difficulty | null;
  /** The section's topic restriction; empty when it accepts any topic. */
  readonly topics: string[];
  readonly required: number;
  readonly available: number;
  readonly missing: number;
}

export interface SectionAvailability {
  readonly position: number;
  readonly name: string;
  readonly requiredCount: number;
  /** Approved questions that match the section's topics and required difficulties. */
  readonly availableCount: number;
  readonly missingCount: number;
  readonly shortfalls: Shortfall[];
}

export interface AvailabilityResult {
  readonly sections: SectionAvailability[];
  readonly errors: Issue[];
}

interface Demand {
  readonly section: number;
  readonly difficulty: Difficulty | null;
  readonly amount: number;
}

const demandsOf = (section: SectionConfig, index: number): Demand[] => {
  const mix = section.difficultyMix;
  if (mix === null) return [{ section: index, difficulty: null, amount: section.questionCount }];
  return [
    { section: index, difficulty: 'EASY' as const, amount: mix.easy },
    { section: index, difficulty: 'MEDIUM' as const, amount: mix.medium },
    { section: index, difficulty: 'HARD' as const, amount: mix.hard },
  ].filter((demand) => demand.amount > 0);
};

const poolServes = (pool: QuestionPool, section: SectionConfig, demand: Demand) =>
  (demand.difficulty === null || pool.difficulty === demand.difficulty) &&
  (section.topics.length === 0 ||
    (pool.topic !== null &&
      section.topics.some((topic) => topicKey(topic) === topicKey(pool.topic ?? ''))));

/**
 * The largest number of questions that can be handed out when every question is used at most
 * once: a maximum flow from the demands (section × difficulty) to the pools that can serve them.
 */
function maxAssignable(
  sections: readonly SectionConfig[],
  demands: readonly Demand[],
  pools: readonly QuestionPool[],
): number {
  // Nodes: 0 = source, 1..D = demands, D+1..D+P = pools, D+P+1 = sink.
  const sink = demands.length + pools.length + 1;
  const capacity = new Map<number, Map<number, number>>();
  const link = (from: number, to: number, amount: number) => {
    if (!capacity.has(from)) capacity.set(from, new Map());
    if (!capacity.has(to)) capacity.set(to, new Map());
    capacity.get(from)?.set(to, amount);
    if (!capacity.get(to)?.has(from)) capacity.get(to)?.set(from, 0);
  };
  demands.forEach((demand, d) => {
    link(0, d + 1, demand.amount);
    const section = sections[demand.section];
    pools.forEach((pool, p) => {
      if (section && poolServes(pool, section, demand)) {
        link(d + 1, demands.length + 1 + p, demand.amount);
      }
    });
  });
  pools.forEach((pool, p) => {
    link(demands.length + 1 + p, sink, pool.count);
  });

  let flow = 0;
  for (;;) {
    // Breadth-first search for an augmenting path (Edmonds–Karp).
    const parent = new Map<number, number>([[0, 0]]);
    const queue = [0];
    while (queue.length > 0 && !parent.has(sink)) {
      const node = queue.shift() ?? 0;
      for (const [next, room] of capacity.get(node) ?? []) {
        if (room > 0 && !parent.has(next)) {
          parent.set(next, node);
          queue.push(next);
        }
      }
    }
    if (!parent.has(sink)) return flow;
    let bottleneck = Number.POSITIVE_INFINITY;
    for (let node = sink; node !== 0; node = parent.get(node) ?? 0) {
      const from = parent.get(node) ?? 0;
      bottleneck = Math.min(bottleneck, capacity.get(from)?.get(node) ?? 0);
    }
    for (let node = sink; node !== 0; node = parent.get(node) ?? 0) {
      const from = parent.get(node) ?? 0;
      capacity.get(from)?.set(node, (capacity.get(from)?.get(node) ?? 0) - bottleneck);
      capacity.get(node)?.set(from, (capacity.get(node)?.get(from) ?? 0) + bottleneck);
    }
    flow += bottleneck;
  }
}

/**
 * Compares what each section needs with the approved questions available.
 *
 * - Per section: for every required difficulty (or for the whole section when it has no mix),
 *   the questions that match its topics. A shortfall names the section, the difficulty and the
 *   topics.
 * - Across sections: a question is used in one section only, so sections that draw on the same
 *   questions must be satisfiable together.
 * - A topic no approved question has is reported on the section's topic field.
 */
export function checkAvailability(
  sections: readonly SectionConfig[],
  pools: readonly QuestionPool[],
): AvailabilityResult {
  const errors: Issue[] = [];
  const knownTopics = new Set(
    pools.flatMap((pool) => (pool.topic === null ? [] : [topicKey(pool.topic)])),
  );
  const results = sections.map((section, index): SectionAvailability => {
    const unknown = section.topics.filter((topic) => !knownTopics.has(topicKey(topic)));
    if (unknown.length > 0) {
      errors.push({
        field: `sections.${String(index)}.topics`,
        message: `Section "${section.name}": no approved question has the topic ${unknown.map((topic) => `"${topic}"`).join(', ')}.`,
      });
    }
    const shortfalls: Shortfall[] = [];
    let availableCount = 0;
    for (const demand of demandsOf(section, index)) {
      const available = pools
        .filter((pool) => poolServes(pool, section, demand))
        .reduce((sum, pool) => sum + pool.count, 0);
      availableCount += available;
      if (available < demand.amount) {
        shortfalls.push({
          difficulty: demand.difficulty,
          topics: [...section.topics],
          required: demand.amount,
          available,
          missing: demand.amount - available,
        });
      }
    }
    return {
      position: index + 1,
      name: section.name,
      requiredCount: section.questionCount,
      availableCount,
      missingCount: shortfalls.reduce((sum, shortfall) => sum + shortfall.missing, 0),
      shortfalls,
    };
  });

  // Only meaningful when every section is satisfiable on its own.
  if (results.every((result) => result.missingCount === 0)) {
    const demands = sections.flatMap(demandsOf);
    const required = demands.reduce((sum, demand) => sum + demand.amount, 0);
    const assignable = maxAssignable(sections, demands, pools);
    if (assignable < required) {
      errors.push({
        field: null,
        message: `Some sections draw on the same questions. Together the sections need ${String(required)} different approved questions, but only ${String(assignable)} can be assigned without using a question twice (${String(required - assignable)} short).`,
      });
    }
  }
  return { sections: results, errors };
}
